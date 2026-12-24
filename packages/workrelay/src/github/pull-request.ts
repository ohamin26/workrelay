import { realpathSync } from 'node:fs';
import { ApiFailure, Blocked, gitRead, githubApi, isRecord } from './transport.js';

const SHA = /^[0-9a-f]{40}(?![\s\S])/;
const ORIGIN = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\n]+\/[^/\n]+)(?![\s\S])/i;
const TARGET = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\/[A-Za-z0-9_.-]+(?![\s\S])/;
const BODY_LIMIT = 64 * 1024;

export type CheckoutInput = { target: string; base: string; branch: string; revision: string; checkout: string };
export type PullRequestInput = CheckoutInput & {
  task: string;
  publication?: { title: string; body: string };
  beforePublish: () => void;
};
export type PullRequestStatus = 'blocked' | 'ambiguous' | 'head_changed' | 'no_pr' | 'remote_head_missing' |
  'merged' | 'closed' | 'draft' | 'open' | 'created';
export type PullRequestObservation = {
  status: PullRequestStatus;
  prUrl?: string;
  localHead?: string;
  remoteHead?: string;
  prHead?: string;
  verifiedHead?: string;
  nextAction?: string;
};

type Pull = Record<string, unknown> & { base: Record<string, unknown>; head: Record<string, unknown> };
class Ambiguous extends Blocked {}
export class HeadChanged extends Blocked {
  constructor(message: string, readonly localHead?: string) { super(message); }
}

function isSha(value: unknown): value is string {
  return typeof value === 'string' && SHA.test(value);
}

function chomp(value: string): string {
  return value.replace(/(?:\r\n|\r|\n)$/, '');
}

function localHead(input: CheckoutInput): string {
  const [owner = '', repo = ''] = typeof input.target === 'string' ? input.target.split('/') : [];
  if (!TARGET.test(input.target) || owner.length > 39 || repo.length > 100 ||
      repo === '.' || repo === '..' || repo.toLowerCase().endsWith('.git')) {
    throw new Blocked('Choose a canonical github.com repository.');
  }
  if (input.base === input.branch || [input.base, input.branch].some(branch =>
    typeof branch !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_./-]*(?![\s\S])/.test(branch) || branch.length > 255 ||
    branch === 'HEAD' || branch.startsWith('refs/'))) {
    throw new Blocked('Choose distinct, valid base and head branch names.');
  }
  if (!isSha(input.revision)) throw new Blocked('A verified Git commit SHA is required for handoff.');
  const git = (...args: string[]) => gitRead(input.checkout, args);
  try {
    git('check-ref-format', 'refs/heads/' + input.base);
    git('check-ref-format', 'refs/heads/' + input.branch);
  } catch {
    throw new Blocked('Choose distinct, valid base and head branch names.');
  }
  try {
    const top = chomp(git('rev-parse', '--show-toplevel'));
    if (realpathSync(top) !== realpathSync(input.checkout) ||
        chomp(git('symbolic-ref', '--quiet', 'HEAD')) !== 'refs/heads/' + input.branch) {
      throw new Blocked('The current checkout does not match the recorded task worktree and branch.');
    }
  } catch (error) {
    if (error instanceof Blocked) throw error;
    throw new Blocked('Cannot read the worktree or publication inputs. Check local paths and permissions.');
  }
  const actual = chomp(git('rev-parse', '--verify', 'HEAD^{commit}'));
  if (!isSha(actual)) throw new Blocked('The local Git HEAD is not a GitHub commit SHA.');
  if (actual !== input.revision) throw new HeadChanged('The local worktree HEAD is not the verified commit.', actual);
  if (git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none') !== '') {
    throw new Blocked('The task worktree must be clean before handing off a pull request.');
  }
  return actual;
}

function verifyOrigin(input: CheckoutInput): void {
  const variants = [['remote', 'get-url', '--all', 'origin'], ['remote', 'get-url', '--push', '--all', 'origin']];
  for (const args of variants) {
    const remotes = chomp(gitRead(input.checkout, args)).split(/\r?\n/);
    const match = remotes.length === 1 ? ORIGIN.exec(remotes[0]!) : null;
    if (match?.[1]?.replace(/\.git$/i, '').toLowerCase() !== input.target.toLowerCase()) {
      throw new Blocked('The origin fetch and push destinations must both be the requested github.com repository.');
    }
  }
}

/** Verify only the local checkout, without contacting GitHub. */
export function verifyCheckout(input: CheckoutInput): string {
  const verified = localHead(input);
  verifyOrigin(input);
  return verified;
}

function reviewedPayload(input: PullRequestInput): string {
  const title = input.publication?.title;
  const body = input.publication?.body;
  const unpaired = /[\uD800-\uDFFF]/u;
  if (typeof title !== 'string' || !title.trim() || Buffer.byteLength(title) > 256 ||
      /\p{Cc}/u.test(title) || unpaired.test(title)) {
    throw new Blocked('A reviewed PR title is required.');
  }
  if (typeof body !== 'string' || !body.trim() || Buffer.byteLength(body) > BODY_LIMIT ||
      body.includes('\0') || unpaired.test(body)) {
    throw new Blocked('The reviewed PR body must be nonempty, bounded UTF-8 text.');
  }
  return JSON.stringify({ base: input.base, head: input.branch, title, body });
}

class Handoff {
  private fields: Omit<PullRequestObservation, 'status'> = {};
  private repoPath: string;
  private pullsPath: string;

  constructor(private input: PullRequestInput) {
    this.repoPath = 'repos/' + input.target;
    this.pullsPath = this.repoPath + '/pulls';
    if (isSha(input.revision)) this.fields.verifiedHead = input.revision;
  }

  private result(status: PullRequestStatus, nextAction: string): PullRequestObservation {
    return { ...this.fields, status, nextAction };
  }

  private failure(error: unknown): PullRequestObservation {
    if (error instanceof HeadChanged) {
      if (error.localHead) this.fields.localHead = error.localHead;
      return this.result('head_changed', error.message);
    }
    if (error instanceof Ambiguous) return this.result('ambiguous', error.message);
    if (error instanceof Blocked) return this.result('blocked', error.message);
    return this.result('blocked', 'Cannot read the worktree or publication inputs. Check local paths and permissions.');
  }

  private sameRepo(value: unknown): boolean {
    return isRecord(value) && typeof value.full_name === 'string' &&
      value.full_name.toLowerCase() === this.input.target.toLowerCase();
  }

  private checkLocal(): void {
    this.fields.localHead = localHead(this.input);
  }

  private checkRepository(): void {
    verifyOrigin(this.input);
    const repo = githubApi([this.repoPath]);
    if (!this.sameRepo(repo) || !isRecord(repo)) {
      throw new Blocked('The requested repository must be a canonical github.com target.');
    }
    if (this.input.publication && (!isRecord(repo.permissions) || repo.permissions.push !== true)) {
      throw new Blocked('GitHub did not confirm write access to the requested repository; no PR was opened.');
    }
  }

  private matches(value: unknown, exactBase = true): value is Pull {
    if (!isRecord(value) || !isRecord(value.base) || !isRecord(value.head) ||
        typeof value.base.ref !== 'string' || typeof value.head.ref !== 'string') {
      throw new Blocked('GitHub returned a pull request with incomplete branch identity.');
    }
    if (value.head.ref !== this.input.branch || (exactBase && value.base.ref !== this.input.base)) return false;
    if (!this.sameRepo(value.base.repo) || !isRecord(value.head.repo) || typeof value.head.repo.full_name !== 'string') {
      throw new Blocked('GitHub returned a pull request with incomplete repository identity.');
    }
    return this.sameRepo(value.head.repo);
  }

  private uniquePull(): Pull | undefined {
    const owner = this.input.target.split('/')[0];
    const pages = githubApi([
      '--paginate', '--slurp', '--method', 'GET', this.pullsPath,
      '-f', 'state=all', '-f', `head=${owner}:${this.input.branch}`, '-f', 'per_page=100',
    ]);
    if (!Array.isArray(pages) || !pages.length || !pages.every(page => Array.isArray(page))) {
      throw new Blocked('Cannot verify that all pull request results were read.');
    }
    const selected = pages.flat().filter((row: unknown): row is Pull => this.matches(row, false));
    if (selected.some(row => row.base.ref !== this.input.base)) {
      throw new Blocked('This branch already has a PR against another base. Review the target on GitHub; no PR was opened.');
    }
    if (selected.length > 1) {
      throw new Ambiguous('Multiple PRs match the same repository, base, and head. Resolve the ambiguity on GitHub.');
    }
    return selected[0];
  }

  private branchSha(branch: string): string | undefined {
    try {
      const ref = githubApi([this.repoPath + '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/')]);
      if (!isRecord(ref) || !isRecord(ref.object) || ref.ref !== 'refs/heads/' + branch ||
          ref.object.type !== 'commit' || !isSha(ref.object.sha)) {
        throw new Blocked('GitHub returned an unexpected branch reference.');
      }
      return ref.object.sha;
    } catch (error) {
      if (error instanceof ApiFailure && error.httpStatus === 404) return undefined;
      throw error;
    }
  }

  private remember(pull: Pull): number {
    const { number, html_url: url } = pull;
    const sha = pull.head.sha;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0 ||
        typeof url !== 'string' || url.toLowerCase() !== `https://github.com/${this.input.target}/pull/${number}`.toLowerCase() ||
        !isSha(sha)) {
      throw new Blocked('GitHub returned an unexpected pull request identity.');
    }
    this.fields.prUrl = url;
    this.fields.prHead = sha;
    return number;
  }

  private reconcileClosed(number: number, afterPost: boolean): PullRequestObservation {
    const detail = githubApi([this.pullsPath + '/' + number]);
    if (!this.matches(detail) || detail.number !== number || detail.state !== 'closed' || typeof detail.merged !== 'boolean') {
      throw new Blocked('Pull request state changed during reconciliation; re-run resume.');
    }
    this.remember(detail);
    if (afterPost && this.fields.prHead !== this.input.revision) {
      return this.result('head_changed', 'The PR was recorded but its HEAD differs from the verified SHA. Inspect the PR; do not retry.');
    }
    const localNote = this.fields.prHead !== this.fields.localHead ?
      ' Local HEAD differs from the terminal PR HEAD; inspect it separately.' : '';
    return detail.merged ?
      this.result('merged', 'The matching PR was already merged; do not create another PR.' + localNote) :
      this.result('closed', 'The matching PR was closed without merging; review it before making further changes.' + localNote);
  }

  private confirmOpen(number: number): PullRequestObservation | undefined {
    const detail = githubApi([this.pullsPath + '/' + number]);
    if (!this.matches(detail) || detail.number !== number || detail.html_url !== this.fields.prUrl) {
      throw new Blocked('The pull request identity changed after lookup; do not hand it off.');
    }
    this.remember(detail);
    if (detail.state === 'closed' && typeof detail.merged === 'boolean') {
      return detail.merged ?
        this.result('merged', 'The pull request was merged during handoff; do not create another PR.') :
        this.result('closed', 'The pull request was closed during handoff; do not create another PR.');
    }
    if (detail.state !== 'open') throw new Blocked('GitHub did not confirm the pull request is open.');
    if (detail.draft === true) return this.result('draft', 'The pull request is a draft, not an open handoff.');
    if (detail.draft !== false) throw new Blocked('GitHub did not confirm a non-draft open pull request.');
    if (this.fields.prHead !== this.input.revision) {
      return this.result('head_changed', 'The pull request HEAD changed after lookup; re-verify before handing it off.');
    }
    return undefined;
  }

  private reconcile(pull: Pull | undefined, afterPost = false, openedStatus: 'open' | 'created' = 'open'):
    PullRequestObservation | undefined {
    delete this.fields.prUrl;
    delete this.fields.remoteHead;
    delete this.fields.prHead;
    let number: number | undefined;
    if (pull) {
      number = this.remember(pull);
      if (pull.state === 'closed') return this.reconcileClosed(number, afterPost);
      if (pull.state !== 'open') throw new Blocked('GitHub returned an unknown pull request state.');
      if (pull.draft === true) return this.result('draft', 'The matching pull request is a draft, not an open handoff.');
      if (pull.draft !== false) {
        throw new Blocked('GitHub did not confirm a non-draft open pull request; do not hand it off.');
      }
    }
    if (!this.branchSha(this.input.base)) throw new Blocked('The base branch is missing or inaccessible on GitHub.');
    const remoteHead = this.branchSha(this.input.branch);
    if (!remoteHead) {
      return this.result('remote_head_missing', 'The matching head branch is not published. Verify the destination before publishing it.');
    }
    this.fields.remoteHead = remoteHead;
    const heads = [this.fields.localHead, remoteHead, this.input.revision];
    if (number !== undefined) heads.push(this.fields.prHead);
    if (!heads.every(head => head === this.input.revision)) {
      return this.result('head_changed', 'Local, remote, PR, or verified HEAD differ. Inspect and re-verify before publication.');
    }
    if (number === undefined) return undefined;
    const changed = this.confirmOpen(number);
    if (changed) return changed;
    this.checkLocal();
    verifyOrigin(this.input);
    return this.result(openedStatus, 'Reuse the matching open PR; no additional PR is needed.');
  }

  private submit(payload: string): PullRequestObservation {
    let created: unknown, failure: Blocked | undefined;
    try {
      // This API takes branch names rather than a compare-and-set HEAD. Always
      // read the exact PR and published commit back. Never repeat a POST here.
      created = githubApi(['--method', 'POST', this.pullsPath, '--input', '-'], payload);
    } catch (error) {
      if (!(error instanceof Blocked)) throw error;
      failure = error;
    }
    const pull = this.uniquePull();
    if (!pull) {
      const hint = 'PR creation could not be confirmed from GitHub. No retry was sent; re-run handoff to reconcile.';
      throw new Blocked(failure ? hint + ' ' + failure.message : hint);
    }
    const number = this.remember(pull);
    if (isRecord(created) && Number.isSafeInteger(created.number) && created.number !== number) {
      throw new Blocked('GitHub returned conflicting PR identities. Inspect the remote; no retry was sent.');
    }
    const openedStatus = isRecord(created) && created.number === number ? 'created' : 'open';
    return this.reconcile(pull, true, openedStatus) ?? this.result('blocked', 'Cannot confirm the published PR.');
  }

  run(): PullRequestObservation {
    let payload: string;
    try {
      this.checkLocal();
      this.checkRepository();
      const existing = this.reconcile(this.uniquePull());
      if (existing) return existing;
      if (!this.input.publication) {
        return this.result('no_pr', 'No matching PR exists; use --publish after verifying and pushing the branch.');
      }
      payload = reviewedPayload(this.input);
      this.checkRepository();
      const preflight = this.reconcile(this.uniquePull());
      if (preflight) return preflight;
      this.checkLocal();
      verifyOrigin(this.input);
    } catch (error) {
      return this.failure(error);
    }
    // Caller holds the task lock and persists an exclusive request marker.
    // A callback failure is authoritative and must prevent the POST.
    this.input.beforePublish();
    try { return this.submit(payload); }
    catch (error) {
      const result = this.failure(error);
      const hint = result.nextAction;
      if (hint?.includes('No retry was sent')) return result;
      return { ...result, nextAction: [hint, 'No retry was sent. Reconcile the existing attempt on GitHub.'].filter(Boolean).join(' ') };
    }
  }
}

export function inspectPullRequest(input: PullRequestInput): PullRequestObservation {
  return new Handoff({ ...input,
    publication: input.publication ? { ...input.publication } : undefined }).run();
}
