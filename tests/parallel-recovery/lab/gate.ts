import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { observe, restoreSummary } from './packages/workrelay/src/comparison/observations.js';
import { localPrerequisites } from './packages/workrelay/src/core/eligibility.js';
import { decide } from './packages/workrelay/src/core/feedback.js';
import { intake, parseReceipt } from './packages/workrelay/src/core/intake.js';
import { currentPlan, freezePlan } from './packages/workrelay/src/core/plan.js';
import { binding, bindOnce, validated } from './packages/workrelay/src/core/route.js';
import { completedRun } from './packages/workrelay/src/core/verification.js';
import { line, ownedDirectory, present, pretty, readPrivate, savePrivate, sha256 } from './packages/workrelay/src/storage/files.js';
import {
  acceptDecision, beginWait, confirmAttempt, readJournal, recordAttempt, reserveAction, startJournal,
  type ActionTarget, type Authorize,
} from './packages/workrelay/src/storage/journal.js';
import { withTaskLock } from './packages/workrelay/src/storage/lock.js';
import { entryDecision, interpretJournal, nextAction } from './packages/workrelay/src/supervisor/decision.js';
import { revocationFile } from './packages/workrelay/src/supervisor/task.js';

type Mode = 'prepare' | 'wait' | 'approve' | 'verify' | 'fail' | 'revoke' | 'moved' | 'recheck';
type State = 'ready' | 'waiting' | 'verified' | 'blocked';
const task = 'parallel-report';
const criteria = [{ id: 'scope', kind: 'scope', required: true, method: 'Compare files', outcome: 'Only report changed' }];

// Each caller holds the supervisor lock while driving the common gate and its
// selected engine. The WorkRelay writers acquire the task lock independently.
export async function gate(root: string, head: string, mode: Mode,
  whenVerified?:()=>void): Promise<{ runId: string; state: State; approved?:boolean; waitId?:string }> {
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Expected a pinned fixture HEAD.');
  const directory = realpathSync(root);
  ownedDirectory(directory);
  const core = join(directory, 'core');
  const log = join(directory, 'log');
  const profile = join(core, 'profile.json');
  const request = join(core, 'input.txt');
  const pinned = join(core, 'pinned-head');
  const changed = join(core, 'changed-head');
  const guard = join(log, task + '.intake.json');

  if (!present(guard)) {
    if (mode !== 'prepare') throw new Error('Prepare the fixture gate before using it.');
    mkdirSync(core, { mode: 0o700 });
    mkdirSync(log, { mode: 0o700 });
    savePrivate(core, 'pinned-head', head);
    savePrivate(core, 'input.txt', 'Prepare the synthetic report.\n');
    savePrivate(core, 'profile.json', line({
      schemaVersion: 1, id: 'report', version: '1', sources: ['file'],
      workspace: { mode: 'directory', path: core }, recordsDir: log,
      roles: { implementer: 'writer', verifier: 'reviewer' },
      verification: [{ method: 'Inspect report', outcome: 'Correct report' }],
    }));
  }
  const raw = intake(['--profile', profile, '--task', task, '--file', request, '--target', 'example/report', '--base', 'main']);
  const input = parseReceipt(raw, log, task + '.intake.json');
  const key = { task, records: log, intakeSha256: input.sha256 };
  if (!present(guard)) {
    const route = binding({}, input);
    await startJournal({ ...key, intake: raw, executionSha256: sha256(pretty(route)) });
    await withTaskLock(log, task, () => {
      bindOnce(input, route);
      freezePlan(input, line(criteria));
    });
  }

  const journal = () => readJournal(key);
  const initial = journal();
  const run = initial.run;
  const result = (state: State) => ({ runId: run.runId, state });
  const plan = currentPlan(input);
  const pin = validated(input)[1];
  if (initial.intake !== raw || initial.executionSha256 !== pin) throw new Error('WorkRelay binding changed.');
  const revision = readPrivate(pinned, 'Pinned fixture HEAD');
  const target = { revision, planSha256: plan.planSha256 };
  const rules = { verifyFirst: true, live: false, planSha256: target.planSha256 };
  const revocation = revocationFile(run);
  const revoked = () => present(join(log, revocation));
  const liveRevision = () => present(changed) ? readPrivate(changed, 'Changed fixture HEAD') : head;
  const permits = (candidate: ActionTarget) => !revoked() && head === revision && liveRevision() === revision &&
    isDeepStrictEqual(candidate, target) && currentPlan(input).planSha256 === target.planSha256 &&
    validated(input)[1] === pin;
  const authorize: Authorize = (candidate, _approval, owner) =>
    owner.runId === run.runId && owner.executionSha256 === pin && permits(candidate);

  if (mode === 'revoke') {
    const entry = entryDecision(initial, rules, { access: 'denied' }, revoked());
    if (entry.type !== 'revoke') throw new Error('Denied authority did not revoke the action.');
    await withTaskLock(log, task, () => {
      if (!revoked()) savePrivate(log, revocation, line({ runId: run.runId }));
    });
  }
  if (mode === 'moved') {
    await withTaskLock(log, task, () => {
      const newRevision = revision === '0'.repeat(40) ? '1'.repeat(40) : '0'.repeat(40);
      if (!present(changed)) savePrivate(core, 'changed-head', newRevision);
    });
  }
  if (!permits(target)) return result('blocked');

  const facts = interpretJournal(initial, rules);
  if (mode === 'prepare') {
    const approved = facts.current?.action.approval;
    return { ...result(facts.waiting ? 'waiting' : 'ready'), waitId:facts.waiting?.wait.id,
      approved:approved?.decisionId === 'approved' && approved.waitingId === initial.waits[0]?.id };
  }
  if (mode === 'wait') {
    const entry = entryDecision(initial, rules, { access: 'needs_input' }, revoked());
    if (entry.type === 'initial-wait') {
      const wait = await beginWait(run, { ...entry.seed, target, retryOf: null });
      return {...result('waiting'),waitId:wait.id};
    }
    return result(facts.waiting ? 'waiting' : 'blocked');
  }
  if (mode === 'approve') {
    const waiting = facts.waiting?.wait;
    if (!waiting) return result(facts.current?.action.approval?.decisionId === 'approved' ? 'ready' : 'blocked');
    const entry = entryDecision(initial, rules, { access: 'allowed', wait: waiting.id, decision: 'approved' }, revoked());
    if (entry.type !== 'approve') return result('blocked');
    await acceptDecision(run, { waitingId: entry.wait.id, decisionId: entry.decisionId, target }, authorize);
    return result('ready');
  }

  const entry = entryDecision(initial, rules, { access: 'allowed' }, revoked());
  if (entry.type !== 'initial' && entry.type !== 'proceed') return result('blocked');
  if (mode === 'recheck' && facts.latestCheck?.attempt?.result?.status !== 'success') return result('blocked');
  if (entry.type === 'initial') await reserveAction(run, { ...entry.seed, target, retryOf: null }, authorize);
  const selected = nextAction(interpretJournal(journal(), rules));
  if (selected.type !== 'verify' || !permits(selected.check.target)) return result('blocked');
  const check = selected.check;
  const evidence = join(log, task + '.' + check.id + '.verification.json');
  if (check.attempt && !present(evidence)) return result('blocked');
  const attempt = check.attempt ?? await recordAttempt(run, check.id, authorize);
  const failed = mode === 'fail';
  const digest = await withTaskLock(log, task, () => {
    if (!permits(check.target)) throw new Error('Fixture verification authority changed.');
    observe(input, check.id, revision, failed);
    restoreSummary(input, check.id);
    return sha256(readPrivate(evidence, 'Independent observation'));
  });
  await confirmAttempt(run, check.id, attempt.id, { status: failed ? 'failure' : 'success', evidenceSha256: digest });
  return withTaskLock(log, task, () => {
    if (!permits(check.target)) return result('blocked');
    const feedback = decide(input, { '--run': check.id, '--revision': revision, '--access': 'allowed' });
    const current = interpretJournal(journal(), rules);
    if (feedback.action === 'repair') {
      nextAction(current, { checkId: check.id, result: {
        action: 'repair', data: {}, attempt: feedback.attempt, revision,
      } });
      return result('blocked');
    }
    if (feedback.action !== 'handoff_ready') return result('blocked');
    const [completed, execution] = completedRun(input, check.id);
    localPrerequisites(input, completed, execution);
    if (completed.revision !== revision) return result('blocked');
    const step = nextAction(current, { checkId: check.id, result: {
      action: 'verified', run: check.id, revision: completed.revision, head: revision,
    } });
    if (step.type !== 'verified' || !permits(check.target)) return result('blocked');
    whenVerified?.();
    return result('verified');
  });
}
