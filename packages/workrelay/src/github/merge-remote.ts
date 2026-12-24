import { validateDestination } from '../core/intake.js';
import { Blocked, githubApi, githubCli, isRecord } from './transport.js';

export const mergeSha = /^[0-9a-f]{40}(?![\s\S])/;

const PR_QUERY = `query($owner:String!, $name:String!, $number:Int!) {
  repository(owner:$owner, name:$name) {
    nameWithOwner
    pullRequest(number:$number) {
      number url state headRepository { nameWithOwner }
      baseRefName headRefName baseRefOid headRefOid
      baseRef { target { oid } branchProtectionRule { id } } headRef { target { oid } }
      isDraft mergeable mergeStateStatus reviewDecision mergedAt mergeCommit { oid }
      reviewThreads(first:100) { pageInfo { hasNextPage } nodes { isResolved } }
    }
  }
}`;

type Eligible = { status: 'eligible'; baseSha: string };
export type MergeObservation = Eligible | { status: 'merged'; mergeSha: string } |
  { status: 'blocked' | 'head_changed'; reason: string } | { status: 'closed' };

type MergeBinding = {
  target: string;
  base: string;
  branch: string;
  prUrl: string;
  verifiedHead: string;
};

function requireEvidence(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Blocked(reason);
}

function sha(value: unknown): value is string {
  return typeof value === 'string' && mergeSha.test(value);
}

function sameName(value: unknown, expected: string): boolean {
  return typeof value === 'string' && value.toLowerCase() === expected.toLowerCase();
}

function at(value: unknown, ...keys: string[]): unknown {
  for (const key of keys) {
    if (!isRecord(value)) return undefined;
    value = value[key];
  }
  return value;
}

export function pullNumber(url: unknown, target: string): number | null {
  if (typeof url !== 'string') return null;
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]{0,9})(?![\s\S])/i.exec(url);
  return match && match[1] && sameName(match[1], target) ? Number(match[2]) : null;
}

/** A private client for one handed-off PR and verified commit. */
export class MergeRemote {
  private readonly number: number;
  private eligibleBase: string | null = null;
  private attempted = false;

  constructor(private readonly binding: MergeBinding) {
    const { prUrl, target, base, branch, verifiedHead } = binding;
    validateDestination(target, base, 'Merge target');
    validateDestination(target, branch, 'Merge branch');
    const number = pullNumber(prUrl, target);
    requireEvidence(number && number <= 2_147_483_647 && sha(verifiedHead) && base !== branch,
      'The PR identity or verified merge commit is invalid.');
    this.number = number;
  }

  private snapshot(): Record<string, unknown> {
    const { target, prUrl, base, branch } = this.binding;
    const [owner, name] = target.split('/');
    const result = githubApi(['graphql', '--input', '-'], JSON.stringify({
      query: PR_QUERY, variables: { owner, name, number: this.number },
    }));
    requireEvidence(isRecord(result) && !Object.hasOwn(result, 'errors'), 'GitHub returned incomplete PR data.');
    const repo = at(result, 'data', 'repository');
    const pull = at(repo, 'pullRequest');
    requireEvidence(isRecord(pull) && sameName(at(repo, 'nameWithOwner'), target) &&
      sameName(at(pull, 'headRepository', 'nameWithOwner'), target) && pull.number === this.number &&
      sameName(pull.url, prUrl) && pull.baseRefName === base && pull.headRefName === branch,
      'The PR target or source no longer matches the handoff.');
    return pull;
  }

  private resolve(pull: Record<string, unknown>): MergeObservation {
    if (pull.headRefOid !== this.binding.verifiedHead) {
      return { status: 'head_changed', reason: 'PR HEAD differs from the verified commit; reverify and obtain approval for the new HEAD.' };
    }
    switch (pull.state) {
      case 'MERGED': return this.confirmedMerge(pull);
      case 'CLOSED': return { status: 'closed' };
      case 'OPEN': return this.openState(pull);
      default: throw new Blocked('GitHub did not confirm the PR lifecycle state.');
    }
  }

  private openState(pull: Record<string, unknown>): MergeObservation {
    requireEvidence(pull.isDraft === false && pull.mergeable === 'MERGEABLE' && pull.mergeStateStatus === 'CLEAN',
      'The PR must be open, non-draft, mergeable and CLEAN.');
    if (at(pull, 'headRef', 'target', 'oid') !== this.binding.verifiedHead) {
      return { status: 'head_changed', reason: 'The published head ref does not match the verified head.' };
    }
    const base = pull.baseRefOid;
    requireEvidence(sha(base) && at(pull, 'baseRef', 'target', 'oid') === base,
      'The current base does not match the PR snapshot.');
    requireEvidence(at(pull, 'baseRef', 'branchProtectionRule') === null,
      'Overlapping classic branch protection requires manual review.');
    const threads = at(pull, 'reviewThreads', 'nodes');
    requireEvidence((pull.reviewDecision === null || pull.reviewDecision === 'APPROVED') &&
      at(pull, 'reviewThreads', 'pageInfo', 'hasNextPage') === false &&
      Array.isArray(threads) && threads.every(thread => at(thread, 'isResolved') === true),
      'Reviews are pending, unresolved or could not be enumerated.');
    return { status: 'eligible', baseSha: base };
  }

  private checkPolicy(): void {
    const { target, base } = this.binding;
    const rules = githubApi([`repos/${target}/rules/branches/${encodeURIComponent(base)}?per_page=100`]);
    requireEvidence(Array.isArray(rules) && rules.length < 100 &&
      rules.every(rule => isRecord(rule) && typeof rule.type === 'string'), 'Cannot enumerate the effective branch rules.');
    requireEvidence(!rules.some(rule => rule.type === 'merge_queue'), 'A merge queue requires a separate workflow.');
    const prs = rules.filter(rule => rule.type === 'pull_request');
    const checks = rules.filter(rule => rule.type === 'required_status_checks');
    requireEvidence(prs.some(rule => at(rule, 'parameters', 'required_review_thread_resolution') === true) &&
      checks.some(rule => at(rule, 'parameters', 'strict_required_status_checks_policy') === true),
      'Active resolved-thread and strict up-to-date required-check rulesets are required.');

    // The PUT pins the head. The server-enforced rules guard a changing base
    // and reviews even if they move after the last observation.
    for (const id of new Set<unknown>(rules.map(rule => rule.ruleset_id))) {
      requireEvidence(typeof id === 'number' && Number.isSafeInteger(id) && id > 0, 'Cannot identify the effective merge ruleset.');
      const detail = githubApi([`repos/${target}/rulesets/${id}`]);
      const bypass = at(detail, 'bypass_actors');
      requireEvidence(at(detail, 'id') === id && at(detail, 'enforcement') === 'active' &&
        Array.isArray(bypass) && bypass.length === 0, 'Ruleset bypass actors must be visible and empty.');
    }

    const names = new Set<string>();
    for (const rule of checks) {
      const required = at(rule, 'parameters', 'required_status_checks');
      requireEvidence(Array.isArray(required), 'No identifiable required check contexts.');
      for (const check of required) {
        const name = at(check, 'context');
        requireEvidence(typeof name === 'string' && name.trim().length > 0, 'No identifiable required check contexts.');
        names.add(name);
      }
    }
    requireEvidence(names.size > 0, 'No identifiable required check contexts.');
    const observed = githubCli([
      'pr', 'checks', String(this.number), '--repo', 'github.com/' + target, '--required', '--json', 'name,bucket,state',
    ]);
    requireEvidence(Array.isArray(observed) && observed.every(check => typeof at(check, 'name') === 'string' &&
      at(check, 'bucket') === 'pass' && at(check, 'state') === 'SUCCESS') &&
      [...names].every(name => observed.some(check => at(check, 'name') === name)),
      'Required checks are missing, skipped, pending or failing.');
  }

  private ancestor(ancestor: string, descendant: string): void {
    if (ancestor === descendant) return;
    const result = githubApi([`repos/${this.binding.target}/compare/${ancestor}...${descendant}?per_page=1`]);
    requireEvidence(at(result, 'status') === 'ahead' && at(result, 'merge_base_commit', 'sha') === ancestor,
      'GitHub did not confirm the expected commit ancestry.');
  }

  private confirmedMerge(pull: Record<string, unknown>): MergeObservation {
    const { target, prUrl, base, branch, verifiedHead } = this.binding;
    const merged = at(pull, 'mergeCommit', 'oid');
    const tip = at(pull, 'baseRef', 'target', 'oid');
    requireEvidence(sha(merged) && sha(tip) && typeof pull.mergedAt === 'string' && pull.mergedAt.length > 0,
      'Missing the actual merge commit, remote base or merge timestamp.');
    const detail = githubApi([`repos/${target}/pulls/${this.number}`]);
    requireEvidence(at(detail, 'number') === this.number && sameName(at(detail, 'html_url'), prUrl) &&
      at(detail, 'state') === 'closed' && at(detail, 'merged') === true && at(detail, 'merge_commit_sha') === merged &&
      at(detail, 'head', 'sha') === verifiedHead && at(detail, 'head', 'ref') === branch && at(detail, 'base', 'ref') === base &&
      ['head', 'base'].every(ref => sameName(at(detail, ref, 'repo', 'full_name'), target)),
      'GitHub did not independently confirm this exact merged PR and commit.');
    this.ancestor(merged, tip);
    return { status: 'merged', mergeSha: merged };
  }

  inspect(): MergeObservation {
    this.eligibleBase = null;
    try {
      const initial = this.resolve(this.snapshot());
      if (initial.status !== 'eligible') return initial;
      this.checkPolicy();
      this.ancestor(initial.baseSha, this.binding.verifiedHead);
      const final = this.resolve(this.snapshot());
      if (final.status === 'eligible') {
        requireEvidence(final.baseSha === initial.baseSha, 'The base moved during inspection; revalidate before merging.');
        this.eligibleBase = final.baseSha;
      }
      return final;
    } catch (error) {
      if (error instanceof Blocked) return { status: 'blocked', reason: error.message };
      throw error;
    }
  }

  /** After a durable attempt reservation. Confirmation always uses a fresh read. */
  submit(recheckLocal: () => void): void {
    const base = this.eligibleBase;
    if (!base || this.attempted) return;
    this.eligibleBase = null;
    this.attempted = true;
    let current: Record<string, unknown>;
    try {
      current = this.snapshot();
      if (current.state !== 'OPEN') return;
      const state = this.resolve(current);
      if (state.status !== 'eligible' || state.baseSha !== base) return;
    } catch (error) {
      if (error instanceof Blocked) return;
      throw error;
    }

    recheckLocal();
    try {
      githubApi(['--method', 'PUT', `repos/${this.binding.target}/pulls/${this.number}/merge`, '--input', '-'],
        JSON.stringify({ sha: this.binding.verifiedHead, merge_method: 'squash' }));
    } catch (error) {
      if (!(error instanceof Blocked)) throw error;
      // A failed or lost acknowledgement never authorizes another PUT.
    }
  }
}
