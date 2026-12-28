import type { Action, ActionSeed, ActionTarget, Attempt, Journal, Wait } from '../storage/journal.js';
import type { SuperviseOptions } from './cli.js';
import type { Decision } from './inspection.js';

type WorkerKind = 'work' | 'recover' | 'repair';
export type Worker = { kind: WorkerKind; action: Action; live: boolean };
type Check = { kind: 'check'; action: Action };
type Position = Worker | Check;
type Repair = Extract<Decision, {action:'repair'}>;
export type JournalMode = { verifyFirst: boolean; live: boolean; planSha256: string };
type Access = Pick<SuperviseOptions, 'access' | 'wait' | 'decision'>;

const restartLimit = 2;
export const workerOutcomes = [
  'completed', 'cancelled', 'failed', 'needs_input', 'interrupted', 'timeout', 'unknown_delivery',
] as const;
export type TurnOutcome = { result: typeof workerOutcomes[number]; revision?: string };

function requireSequence(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid supervisor journal sequence.');
}

function initialSlot(mode: JournalMode): Pick<ActionSeed, 'slot' | 'kind'> {
  return mode.verifyFirst ? {slot:'check-0', kind:'verify'} : {slot:'initial', kind:'start'};
}

function sameTarget(a: ActionTarget, b: ActionTarget) {
  return a.revision === b.revision && a.planSha256 === b.planSha256;
}

// Storage checks the file format, IDs, and the equality of matched approvals.
// This pass checks the order in which this supervisor can produce those rows.
export function interpretJournal(journal: Journal, mode: JournalMode) {
  const first = initialSlot(mode);
  let current: Position | undefined;
  let latestCheck: Action | undefined;
  let run: string | null = null;
  let early = false;
  let waitsUsed = 0;
  let turns = 0;
  let restarts = 0;
  let repairs = 0;
  let repairSlot = 0;

  function waitReason(wait: Wait, before: Position | undefined) {
    requireSequence(wait.retryOf === null && wait.target.planSha256 === mode.planSha256);
    if (!before) {
      requireSequence(wait.slot === first.slot && wait.kind === first.kind);
      return 'approval_required' as const;
    }
    requireSequence(before.kind !== 'check' && before.action.attempt?.result?.status === 'failure' &&
      wait.slot === 'answer-' + before.action.id && wait.kind === 'start');
    return 'needs_input' as const;
  }

  for (const action of journal.actions) {
    const {slot, kind, target, approval, attempt, retryOf} = action;
    requireSequence(retryOf === null && target.planSha256 === mode.planSha256);
    const prior = current;
    const confirmed = prior?.action.attempt?.result?.status;

    if (approval) {
      const wait = journal.waits[waitsUsed++];
      requireSequence(wait && wait.id === approval.waitingId && wait.slot === slot &&
        wait.kind === kind && sameTarget(wait.target, target));
      waitReason(wait, prior);
    }

    if (slot.startsWith('early-')) {
      requireSequence(prior && prior.kind !== 'check' && prior.live && prior.action.attempt &&
        !early && slot === 'early-' + prior.action.attempt.id && kind === 'verify' && !approval);
      early = true;
      if (attempt?.result?.status === 'failure') repairs++;
      continue;
    }
    early = false;

    if (!prior) {
      requireSequence(slot === first.slot && kind === first.kind);
    } else if (kind === 'verify') {
      requireSequence(prior.kind !== 'check' && confirmed === 'success' && slot === 'check-' + turns);
    }

    if (kind === 'verify') {
      latestCheck = action;
      if (attempt?.result) run = action.id;
      current = {kind:'check', action};
      continue;
    }

    let workerKind: WorkerKind = 'work';
    if (kind === 'repair') {
      requireSequence(prior?.kind === 'check' && confirmed === 'failure' &&
        sameTarget(prior.action.target, target) && (slot === 'repair-1' || slot === 'repair-2'));
      const index = Number(slot.slice('repair-'.length));
      // Feedback packets can predate supervision or belong to an early check.
      requireSequence(index > repairSlot);
      repairSlot = index;
      workerKind = 'repair';
      if (attempt) repairs++;
    } else if (prior) {
      if (slot === 'restart-' + (restarts + 1)) {
        requireSequence(prior.kind !== 'check' && confirmed === 'failure' && restarts < restartLimit && !approval);
        workerKind = 'recover';
        if (attempt) restarts++;
      } else {
        requireSequence(approval && slot === 'answer-' + prior.action.id);
      }
    }
    turns++;
    current = {kind:workerKind, action, live:mode.live && workerKind !== 'repair'};
  }

  requireSequence(journal.waits.length - waitsUsed <= 1);
  const wait = journal.waits[waitsUsed];
  const waiting = wait && {wait, reason:waitReason(wait, current)};
  return {journal, mode, first, current, latestCheck, waiting, turns, repairSlot, status:{run, restarts, repairs}};
}

type Facts = ReturnType<typeof interpretJournal>;
type Stop = { type:'stop'; state:'needs_input' | 'cancelled'; reason:string; waitId?:string };
const stop = (reason: string, waitId?: string): Stop => ({type:'stop', state:'needs_input', reason, waitId});

type Initial = { type:'initial'; seed:Pick<ActionSeed, 'kind' | 'slot'> };
type Entry = Stop | Initial | { type:'revoke' } | { type:'proceed' }
  | { type:'approve'; wait:Wait; decisionId:string }
  | { type:'initial-wait'; seed:Pick<ActionSeed, 'kind' | 'slot'> };

export function entryDecision(journal: Journal, mode: JournalMode, options: Access, revoked: boolean): Entry {
  if (options.access === 'denied' || revoked) return {type:'revoke'};
  const facts = interpretJournal(journal, mode);
  if (facts.waiting) {
    const {wait, reason} = facts.waiting;
    return options.access === 'allowed' && options.wait === wait.id && options.decision
      ? {type:'approve', wait, decisionId:options.decision}
      : stop(reason, wait.id);
  }
  if (options.access !== 'allowed' && !facts.current) return {type:'initial-wait', seed:facts.first};
  if (options.decision && !facts.journal.actions.some(a =>
    a.approval?.waitingId === options.wait && a.approval?.decisionId === options.decision)) {
    throw new Error('Decision belongs to another wait.');
  }
  if (options.access !== 'allowed') return stop('needs_input');
  return facts.current ? {type:'proceed'} : {type:'initial', seed:facts.first};
}

type Verification = { type:'verify'; check:Action };
type VerificationOutcome = { checkId:string; result:Decision };
type Dispatch = { type:'worker'; worker:Worker };
type Step = Verification | Dispatch | Stop | { type:'verified'; result:Extract<Decision, {action:'verified'}> }
  | { type:'repair'; seed:ActionSeed; result:Repair };

// A reservation made after a failed check still needs its original repair
// packet until the worker attempt exists. An attempted repair uses turn evidence.
export function nextAction(facts: Facts, observed?: VerificationOutcome): Step {
  const {current, latestCheck, mode} = facts;
  requireSequence(current && !facts.waiting);
  const pendingRepair = current.kind === 'repair' && !current.action.attempt;
  if (current.kind !== 'check' && !pendingRepair) {
    requireSequence(!observed);
    return {type:'worker', worker:current};
  }
  requireSequence(latestCheck);
  if (!observed) return {type:'verify', check:latestCheck};

  const {result, checkId} = observed;
  requireSequence(checkId === latestCheck.id);
  if (result.action === 'stop') return stop(result.reason);
  if (result.action === 'provisional') return stop('validation_failed');
  requireSequence(result.revision === latestCheck.target.revision);
  if (result.action === 'verified') {
    requireSequence(!pendingRepair && result.run === checkId && latestCheck.attempt?.result?.status === 'success');
    return {type:'verified', result};
  }
  const slot = 'repair-' + result.attempt;
  requireSequence(latestCheck.attempt?.result?.status === 'failure' &&
    (result.attempt === 1 || result.attempt === 2) && (pendingRepair ? current.action.slot === slot : result.attempt > facts.repairSlot));
  return {type:'repair', seed:{slot, kind:'repair', target:{revision:result.revision, planSha256:mode.planSha256}, retryOf:null}, result};
}

type TurnDecision = Stop | { type:'restart'; seed:Pick<ActionSeed, 'slot' | 'kind'> }
  | { type:'answer-wait' | 'check'; seed:ActionSeed };

export function afterTurn(facts: Facts, actionId: string, outcome: TurnOutcome): TurnDecision {
  const {current, turns, status, mode} = facts;
  requireSequence(current && current.kind !== 'check' && current.action.id === actionId &&
    current.action.attempt && !facts.waiting);
  const {result, revision} = outcome;
  if (result !== 'unknown_delivery') {
    requireSequence(current.action.attempt.result?.status === (result === 'completed' ? 'success' : 'failure'));
  }
  if (result === 'cancelled') return {type:'stop', state:'cancelled', reason:'cancelled'};
  if (result === 'interrupted') {
    if (status.restarts >= restartLimit) return stop('restart_limit');
    return {type:'restart', seed:{slot:'restart-' + (status.restarts + 1), kind:'start'}};
  }
  if (result === 'needs_input' && revision) {
    return {type:'answer-wait', seed:{slot:'answer-' + actionId, kind:'start',
      target:{revision, planSha256:mode.planSha256}, retryOf:null}};
  }
  if (result !== 'completed' || !revision) return stop(result === 'failed' ? 'agent_failed' : result);
  return {type:'check', seed:{slot:'check-' + turns, kind:'verify',
    target:{revision, planSha256:mode.planSha256}, retryOf:null}};
}

type Delivery = {type:'deliver'} | {type:'unknown_delivery'}
  | {type:'read' | 'probe'; attempt:Attempt};

export function deliveryDecision(worker: Worker, hasEvidence: boolean): Delivery {
  const {attempt} = worker.action;
  if (!attempt) {
    requireSequence(!hasEvidence);
    return {type:'deliver'};
  }
  if (hasEvidence) return {type:'read', attempt};
  if (attempt.result || worker.live) return {type:'unknown_delivery'};
  return {type:'probe', attempt};
}
