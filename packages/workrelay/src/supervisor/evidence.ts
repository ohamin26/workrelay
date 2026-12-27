import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Intake } from '../core/intake.js';
import { currentPlan } from '../core/plan.js';
import { RECORDED_RUN_LIMIT, type VerificationRun } from '../core/runs.js';
import { validateRunChecks } from '../core/verification.js';
import { InvalidInput, json, object, present, readPrivate, sha256 } from '../storage/files.js';
import { type Action, type Journal } from '../storage/journal.js';
import { interpretJournal, type JournalMode } from './decision.js';
import { readNotice } from './notice.js';
import { validateRegression } from './regression.js';
import { checkpoint, claimedSupervision, revocationFile, type Task } from './task.js';

export function requireCurrent(condition: unknown): asserts condition {
  if (!condition) throw new InvalidInput('Verification evidence is unavailable or has changed.');
}

export function readSeal(task: Pick<Task, 'input' | 'pin' | 'plan'>, action: Action, result: VerificationRun) {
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

// The same pure journal interpretation drives resume and remote eligibility.
// No intermediate check or public-facing notice can serve as a final receipt.
function finalCheck(journal: Journal, mode: JournalMode,
  result: VerificationRun, lastRun: unknown, revoked: boolean): Action {
  requireCurrent(!revoked && result.state === 'completed');
  const {current, waiting} = interpretJournal(journal, mode);
  requireCurrent(!waiting && current?.kind === 'check');
  const final = current.action;
  requireCurrent(final === journal.actions.at(-1) && final.id === result.run && lastRun === final.id &&
    final.target.planSha256 === result.planSha256 && final.attempt?.result?.status === 'success');
  return final;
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

  const {journal, mode} = claimedSupervision(input, status.provider as string);
  const plan = currentPlan(input);
  requireCurrent(mode.planSha256 === plan.planSha256);
  const final = finalCheck(journal, mode, result, checkpoint(input).lastRun,
    present(join(records, revocationFile(journal.run))));
  requireCurrent(readSeal({ input, pin:journal.executionSha256, plan }, final, result).head === result.revision);
}
