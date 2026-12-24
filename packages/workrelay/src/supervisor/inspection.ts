import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { checkpointPath, readCheckpoint, saveCheckpoint } from '../core/checkpoint.js';
import type { Intake } from '../core/intake.js';
import { currentPlan } from '../core/plan.js';
import { readNotice } from './notice.js';
import { resolveDestination } from '../core/destination.js';
import { decide, history } from '../core/feedback.js';
import { ensureLatest, readRun, RECORDED_RUN_LIMIT, type VerificationRun } from '../core/runs.js';
import { checkedOutcomes, recordObservations, validateRunChecks } from '../core/verification.js';
import { InvalidInput, json, line, object, present, readPrivate, recordedTime, savePrivate, sha256, type Fields } from '../storage/files.js';
import { withTaskLock } from '../storage/lock.js';
import { readJournal, confirmAttempt, recordAttempt, reserveAction, type Action } from '../storage/journal.js';
import type { Validator } from '../providers/validator.js';
import { validateRegression } from './regression.js';
import { checkpoint, type Task } from './task.js';

function requireCurrent(condition: unknown): asserts condition {
  if (!condition) throw new InvalidInput('Verification evidence is unavailable or has changed.');
}

export type Decision =
  | { action: 'repair'; data: Fields; attempt: number; revision: string }
  | { action: 'stop'; reason: string }
  | { action: 'verified'; run: string; revision: string; head: string }
  | { action: 'provisional'; revision: string };

function readSeal(task: Pick<Task, 'input' | 'pin' | 'plan'>, action: Action, result: VerificationRun) {
  const {input, plan, pin} = task;
  const prefix = join(input.records, input.task + '.' + action.id);
  const raw = readPrivate(prefix + '.verification.json', 'Verification', RECORDED_RUN_LIMIT);
  const receipt = readPrivate(prefix + '.observation.json', 'Independent observation');
  const seal = object(json(receipt, 'Observation'), ['attempt', 'digest', 'head', 'regression', 'prior'], 'Observation');
  requireCurrent(seal.attempt === action.attempt?.id && seal.digest === sha256(raw) &&
    typeof seal.head === 'string' && /^[a-f0-9]{40}$/.test(seal.head) &&
    action.kind === 'verify' && result.revision === action.target.revision &&
    result.planSha256 === plan.planSha256 && result.executionSha256 === pin);
  const evidenceSha256 = sha256(receipt);
  const status = result.state === 'completed' ? 'success' as const : 'failure' as const;
  const confirmation = { status, evidenceSha256 };
  if (action.attempt?.result) requireCurrent(isDeepStrictEqual(action.attempt.result, confirmation));
  validateRunChecks(input, result, plan.criteria);
  requireCurrent(['completed','blocked'].includes(result.state));
  const regression = validateRegression(seal.regression, result.checks.filter(c => c.required));
  return { head: seal.head, regression, prior: seal.prior, confirmation };
}

// Called under both locks, including on the last check before a remote write.
// Old direct receipts have no journal. Once claimed, neither a restored receipt
// nor the public-facing status summary can stand in for the final observation.
export function confirmCompletion(input: Intake, result: VerificationRun, provider?: string) {
  const { records, task, sha256: intakeSha256 } = input;
  const file = (suffix: string) => join(records, task + suffix);
  const supervised = present(file('.supervision.json')) || present(file('.journal.json')) ||
    sha256(readPrivate(file('.intake.json'), 'Intake')) !== intakeSha256;
  if (!supervised && !provider) return;
  const status = readNotice(input);
  requireCurrent(status && status.state === 'verified' && status.reason === 'verified' &&
    status.notice === null && status.run === result.run && (!provider || status.provider === provider));
  if (!supervised) return;

  const journal = readJournal({ records, task, intakeSha256 });
  const binding = object(json(readPrivate(file('.supervision.json'), 'Supervision binding'), 'Supervision binding'),
    ['schemaVersion','records','task','intakeSha256','runId','provider','plan','execution','workspace',
      'validator','validatorSha256','validatorPath','live','verifyFirst','guidance'], 'Supervision binding');
  const { executionSha256: pin } = journal;
  const plan = currentPlan(input);
  requireCurrent(binding.schemaVersion === 1 && binding.records === records && binding.task === task &&
    binding.intakeSha256 === intakeSha256 && binding.runId === journal.run.runId &&
    binding.provider === status.provider && binding.plan === plan.planSha256 && binding.execution === pin &&
    journal.waits.every(wait => journal.actions.some(a => a.approval?.waitingId === wait.id)));
  const final = journal.actions.at(-1);
  requireCurrent(final && final.kind === 'verify' && final.slot.startsWith('check-') &&
    final.id === result.run && final.target.planSha256 === result.planSha256 &&
    final.attempt?.result?.status === 'success' && checkpoint(input).lastRun === final.id);
  requireCurrent(readSeal({ input, pin, plan }, final, result).head === result.revision);
}

export function repairHead(task: Task, index: number) {
  const rows = history(task.input, task.binding, task.pin);
  const prior = rows[index - 1];
  if (!prior) return;
  const action = task.checked().actions.find(a => a.kind === 'verify' && a.id === prior.run);
  if (action?.attempt?.result) return readSeal(task, action, readRun(task.input, action.id)).head;
}

export async function inspect(task: Task, validator: Validator, slot: string, provisional: boolean,
  boundary: (name: string) => void, expectedRevision?: string): Promise<Decision> {
  const { run, input, plan, binding, pin } = task;
  const locked = <T>(fn: () => T) => withTaskLock(input.records, input.task, fn);
  const revision = await validator.revision();
  if (expectedRevision !== undefined) requireCurrent(revision === expectedRevision);
  const target = { revision, planSha256: plan.planSha256 };
  const authorize = () => task.checked().run.runId === run.runId;
  const action = task.checked().actions.find(row => row.slot === slot) ??
    await reserveAction(run, {slot, kind: 'verify', target, retryOf: null}, authorize);
  requireCurrent(action.kind === 'verify' && isDeepStrictEqual(action.target, target));
  const attempt = action.attempt ?? await recordAttempt(run, action.id, authorize);
  const path = join(input.records, input.task + '.' + action.id + '.verification.json');
  if (!action.attempt) {
    const prior = await locked(() => {
      task.checked();
      return checkpoint(input);
    });
    const observation = await validator.verify({run: action.id, criteria: plan.criteria, planSha256: plan.planSha256, provisional});
    requireCurrent(observation.revision === revision);
    const checks = checkedOutcomes(input, plan.planSha256, revision, plan.criteria, observation.checks);
    const required = checks.filter(row => row.required);
    const regression = validateRegression(observation.regression, required);
    const failed = required.some(row => row.status !== 'pass');
    if (typeof prior.lastRun === 'string') {
      const previous = recordedTime(readRun(input, prior.lastRun).observedAt);
      requireCurrent(previous !== null);
      const wait = previous + 1000 - Date.now();
      requireCurrent(wait <= 1000);
      if (wait > 0) await delay(wait);
    }
    requireCurrent(await validator.revision() === revision);
    await locked(() => {
      task.checked();
      requireCurrent(isDeepStrictEqual(checkpoint(input), prior));
      if (provisional && !failed) return;
      recordObservations(input, action.id, {
        revision, planSha256: plan.planSha256, checks: observation.checks,
        state: failed ? 'blocked' : 'completed',
        nextAction: failed ? 'Resolve required failures and rerun all checks.' : '',
      }, digest => savePrivate(input.records, input.task + '.' + action.id + '.observation.json',
        line({attempt:attempt.id, digest, head:observation.head, regression, prior:sha256(line(prior))})));
      boundary('verification');
    });
    if (provisional && !failed) {
      await confirmAttempt(run, action.id, attempt.id, { status:'success', evidenceSha256: sha256(line({revision, provisional})) });
      return { action:'provisional', revision };
    }
  }
  // Never rerun an unconfirmed validator or trust a checkpoint alone. Recover
  // a missing summary only from this exact immutable, current observation.
  requireCurrent(present(path) && await validator.revision() === revision);
  const {result, seal} = await locked(() => {
    task.checked();
    const result = readRun(input, action.id);
    ensureLatest(input, result);
    const seal = readSeal(task, { ...action, attempt }, result);
    const saved = readCheckpoint(input, checkpointPath(input));
    requireCurrent(saved.planSha256 === plan.planSha256 && saved.executionSha256 === pin);
    const notes = saved.notes as Fields;
    if (notes.lastRun !== action.id) {
      requireCurrent(sha256(line(notes)) === seal.prior);
      saveCheckpoint(input, checkpointPath(input), line({...notes, lastRun:action.id,
        lastCheck:'See the latest private verification record.',
        nextAction:'Use the recorded decision and active verification plan.'}));
    }
    requireCurrent(checkpoint(input).lastRun === action.id);
    return { result, seal };
  });
  await confirmAttempt(run, action.id, attempt.id, seal.confirmation);
  requireCurrent(await validator.revision() === revision);
  return locked((): Decision => {
    const confirmed = task.checked().actions.find(row => row.id === action.id);
    requireCurrent(confirmed?.attempt?.result);
    ensureLatest(input, result);
    requireCurrent(checkpoint(input).lastRun === action.id);
    readSeal(task, confirmed, readRun(input, action.id));
    if (result.state === 'completed' && (revision.length !== 40 || !resolveDestination(input))) {
      return {action:'verified', run:action.id, revision, head:seal.head};
    }
    const step = decide(input, {'--run':action.id, '--revision':revision, '--access':'allowed'});
    if (step.action === 'handoff_ready') return {action:'verified', run:action.id, revision, head:seal.head};
    if (step.action !== 'repair' && step.reason !== 'already_assigned') return {action:'stop', reason:step.reason};
    const assigned = history(input, binding, pin).at(-1);
    requireCurrent(assigned && assigned.run === action.id);
    boundary('assignment');
    const data: Fields = { failures: assigned.failures };
    if (seal.regression) data.regression = seal.regression;
    if (seal.head !== revision) data.recheck = 'The checkout differed from HEAD during verification. Inspect the diff and preserve unrelated work. ' +
      'If the approved fix leaves the same HEAD, index and worktree clean, finish for full ' +
      'reverification without creating a commit. Never discard changes just to get a clean tree.';
    return {action:'repair', data, attempt:assigned.attempt, revision};
  });
}
