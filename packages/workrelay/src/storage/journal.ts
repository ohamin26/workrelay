import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  INPUT_LIMIT, InvalidInput, RecordError, descriptiveText, json, line, now, object, ownedDirectory,
  readPrivate, recordedTime, replacePrivate, savePrivate, sha256, slug, version,
} from './files.js';
import { withTaskLock } from './lock.js';

const FORMAT = 'workrelay-task-journal';
const SCHEMA_VERSION = 1;

export interface JournalKey {
  records: string;
  task: string;
  intakeSha256: string;
}

export interface RunKey extends JournalKey {
  runId: string;
}

export interface StartInput extends JournalKey {
  executionSha256: string;
  /** A generated intake receipt, with only the digest of the request. */
  intake?: string;
}

export interface ActionTarget {
  planSha256: string;
  revision: string;
}

export interface ActionSeed {
  slot: string;
  kind: 'start' | 'verify' | 'repair';
  target: ActionTarget;
  retryOf: string | null;
}

export interface Approval {
  waitingId: string;
  decisionId: string;
}

export interface Result {
  status: 'success' | 'failure';
  evidenceSha256: string;
}

export interface Attempt {
  id: string;
  at: string;
  result: Result | null;
}

export interface Action extends ActionSeed {
  id: string;
  approval: Approval | null;
  attempt: Attempt | null;
}

export interface Wait extends ActionSeed {
  id: string;
}

export interface Journal {
  run: RunKey;
  executionSha256: string;
  intake: string | null;
  waits: Wait[];
  actions: Action[];
}

export type Authorize = (
  target: Readonly<ActionTarget>,
  approval: Readonly<Approval> | null,
  run: Readonly<RunKey & { executionSha256: string }>,
) => boolean;

interface Guard {
  schemaVersion: 1;
  format: typeof FORMAT;
  recordsDir: string;
  task: string;
  intakeSha256: string;
  runId: string;
  executionSha256: string;
}

const seedKeys = ['slot', 'kind', 'target', 'retryOf'];
const guardKeys = ['schemaVersion', 'format', 'recordsDir', 'task', 'intakeSha256', 'runId', 'executionSha256'];
const shaPattern = /^[0-9a-f]{64}$/;
const runPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const revisionPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function matches(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new InvalidInput(`Invalid ${label}.`);
  return value;
}

function validateKey(key: JournalKey): JournalKey {
  const records = key.records;
  ownedDirectory(records);
  if (realpathSync(records) !== records) throw new InvalidInput('Expected the canonical private records directory.');
  return { records, task: slug(key.task, 'Task ID'), intakeSha256: matches(key.intakeSha256, shaPattern, 'intake digest') };
}

function guardPath(key: JournalKey): string {
  return join(key.records, `${key.task}.intake.json`);
}

function journalName(key: JournalKey): string {
  return `${key.task}.journal.json`;
}

function readUnlinked(path: string, label: string): string {
  const stat = lstatSync(path);
  if (stat.nlink !== 1) throw new InvalidInput(`${label} must have a single link.`);
  return readPrivate(path, label);
}

function parseGuard(key: JournalKey, raw: string): Guard {
  const data = object(json(raw, 'Journal intake guard'), guardKeys, 'Journal intake guard');
  if (data.schemaVersion !== SCHEMA_VERSION || data.format !== FORMAT || data.task !== key.task ||
      data.recordsDir !== key.records || data.intakeSha256 !== key.intakeSha256) {
    throw new InvalidInput('Journal guard does not match the current intake or records directory.');
  }
  return {
    schemaVersion: SCHEMA_VERSION, format: FORMAT, task: key.task, recordsDir: key.records, intakeSha256: key.intakeSha256,
    executionSha256: matches(data.executionSha256, shaPattern, 'execution digest'),
    runId: matches(data.runId, runPattern, 'supervisor ID'),
  };
}

function validateReceipt(key: JournalKey, raw: unknown): string | null {
  if (raw === null) return null; // The phase-three fixtures use only the digest.
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > INPUT_LIMIT || sha256(raw) !== key.intakeSha256) {
    throw new InvalidInput('Journal intake receipt does not match its digest.');
  }
  const receipt = object(json(raw, 'Intake receipt'), [
    'skillVersion', 'profile', 'task', 'source', 'workspace', 'recordsDir', 'roles',
    'verification', 'destination', 'suggestedDestination', 'publicationAuthority',
  ], 'Intake receipt', ['receiptSchemaVersion', 'implementationMethod']);
  if (receipt.task !== key.task || receipt.recordsDir !== key.records || receipt.publicationAuthority !== 'not_granted' ||
      (receipt.receiptSchemaVersion === undefined ? receipt.skillVersion !== '0.1.0' : receipt.receiptSchemaVersion !== 1) ||
      (receipt.implementationMethod !== undefined &&
       receipt.implementationMethod !== 'native' && receipt.implementationMethod !== 'pstack')) {
    throw new InvalidInput('Journal intake receipt does not match the task or records directory.');
  }
  version(receipt.skillVersion, 'Intake skill version');
  const source = object(receipt.source, ['type', 'sha256'], 'Intake source');
  if (source.type !== 'chat' && source.type !== 'file') throw new InvalidInput('Unknown intake source.');
  matches(source.sha256, shaPattern, 'request digest');
  const profile = object(receipt.profile, ['id', 'version'], 'Intake profile');
  slug(profile.id, 'Profile ID');
  version(profile.version, 'Profile version');
  const workspace = object(receipt.workspace, ['mode', 'path'], 'Intake workspace');
  descriptiveText(workspace.mode, 'Workspace mode');
  descriptiveText(workspace.path, 'Workspace path');
  const roles = object(receipt.roles, ['implementer', 'verifier'], 'Intake roles');
  descriptiveText(roles.implementer, 'Implementer role');
  descriptiveText(roles.verifier, 'Verifier role');
  for (const destination of [receipt.destination, receipt.suggestedDestination]) {
    if (destination === null) continue;
    const data = object(destination, ['target', 'base'], 'Intake destination');
    descriptiveText(data.target, 'Target repository');
    descriptiveText(data.base, 'Target branch');
  }
  if (!Array.isArray(receipt.verification) || !receipt.verification.length) {
    throw new InvalidInput('Invalid receipt verification criteria.');
  }
  for (const item of receipt.verification) {
    const criterion = object(item, ['method', 'outcome'], 'Intake verification item');
    descriptiveText(criterion.method, 'Verification method');
    descriptiveText(criterion.outcome, 'Verification outcome');
  }
  return raw;
}

function validateTarget(value: unknown): ActionTarget {
  const data = object(value, ['planSha256', 'revision'], 'Action target');
  return {
    planSha256: matches(data.planSha256, shaPattern, 'plan digest'),
    revision: matches(data.revision, revisionPattern, 'target revision'),
  };
}

function validateSeed(input: Record<string, unknown>): ActionSeed {
  const kind = input.kind;
  if (kind !== 'start' && kind !== 'verify' && kind !== 'repair') {
    throw new InvalidInput('Unknown supervisor action.');
  }
  return {
    slot: slug(input.slot, 'Action slot'), kind, target: validateTarget(input.target),
    retryOf: input.retryOf === null ? null : matches(input.retryOf, runPattern, 'retry origin ID'),
  };
}

function sameTarget(a: ActionTarget, b: ActionTarget): boolean {
  return a.planSha256 === b.planSha256 && a.revision === b.revision;
}

function sameSeed(a: ActionSeed, b: ActionSeed): boolean {
  return a.slot === b.slot && a.kind === b.kind && a.retryOf === b.retryOf && sameTarget(a.target, b.target);
}

function validateApproval(value: unknown): Approval | null {
  if (value === null) return null;
  const data = object(value, ['waitingId', 'decisionId'], 'Action approval');
  return { waitingId: matches(data.waitingId, runPattern, 'wait ID'), decisionId: slug(data.decisionId, 'Decision ID') };
}

function validateResult(value: unknown): Result {
  const data = object(value, ['status', 'evidenceSha256'], 'Attempt result');
  if (data.status !== 'success' && data.status !== 'failure') throw new InvalidInput('Unknown attempt result.');
  return { status: data.status, evidenceSha256: matches(data.evidenceSha256, shaPattern, 'evidence digest') };
}

function validateAttempt(value: unknown): Attempt | null {
  if (value === null) return null;
  const data = object(value, ['id', 'at', 'result'], 'Action attempt');
  if (typeof data.at !== 'string' || recordedTime(data.at) === null) throw new InvalidInput('Invalid attempt timestamp.');
  return {
    id: matches(data.id, runPattern, 'attempt ID'), at: data.at,
    result: data.result === null ? null : validateResult(data.result),
  };
}

function parseWait(value: unknown): Wait {
  const data = object(value, [...seedKeys, 'id'], 'Approval wait');
  return { ...validateSeed(data), id: matches(data.id, runPattern, 'wait ID') };
}

function parseAction(value: unknown): Action {
  const data = object(value, [...seedKeys, 'id', 'approval', 'attempt'], 'Supervisor action');
  return {
    ...validateSeed(data), id: matches(data.id, runPattern, 'action ID'),
    approval: validateApproval(data.approval), attempt: validateAttempt(data.attempt),
  };
}

function requireUnique(values: string[], label: string): void {
  if (new Set(values).size !== values.length) throw new InvalidInput(`Duplicate ${label} in journal.`);
}

function validateRetry(seed: ActionSeed, prior: Map<string, Action>, separateApproval: boolean): void {
  if (seed.retryOf === null) return;
  const source = prior.get(seed.retryOf);
  if (!source || source.attempt?.result?.status !== 'failure' ||
      source.kind !== seed.kind || !sameTarget(source.target, seed.target)) {
    throw new InvalidInput('A retry requires confirmed failure for the same action and target.');
  }
  if (source.approval !== null && !separateApproval) {
    throw new InvalidInput('Retrying an approved action requires a new approval.');
  }
}

function validateHistory(waits: Wait[], actions: Action[]): void {
  const byWait = new Map(waits.map(wait => [wait.id, wait]));
  const usedWaits = new Set<string>();
  const priorActions = new Map<string, Action>();
  const slots = new Set(waits.map(wait => wait.slot));
  const retrySlots = waits.flatMap(wait => wait.retryOf === null ? [] : [wait.retryOf]);
  const decisions: string[] = [];
  const ids = waits.map(wait => wait.id);
  requireUnique(waits.map(wait => wait.slot), 'approval slot');
  for (const action of actions) {
    validateRetry(action, priorActions, action.approval !== null);
    if (action.approval === null) {
      if (slots.has(action.slot)) throw new InvalidInput('Duplicate action slot in journal.');
      slots.add(action.slot);
      if (action.retryOf !== null) retrySlots.push(action.retryOf);
    } else {
      const wait = byWait.get(action.approval.waitingId);
      if (!wait || !sameSeed(action, wait) || usedWaits.has(wait.id)) {
        throw new InvalidInput('Action approval does not match a unique wait.');
      }
      usedWaits.add(wait.id);
      decisions.push(action.approval.decisionId);
    }
    priorActions.set(action.id, action);
    ids.push(action.id);
    if (action.attempt !== null) ids.push(action.attempt.id);
  }
  for (const wait of waits) validateRetry(wait, priorActions, true);
  if (waits.length - usedWaits.size > 1) throw new InvalidInput('Ambiguous pending approval waits.');
  requireUnique(ids, 'record ID');
  requireUnique(decisions, 'decision ID');
  requireUnique(retrySlots, 'retry');
}

function load(key: JournalKey): { state: Journal; raw: string; guardRaw: string } {
  const guardRaw = readUnlinked(guardPath(key), 'Journal intake guard');
  const guard = parseGuard(key, guardRaw);
  const raw = readUnlinked(join(key.records, journalName(key)), 'Supervisor journal');
  const data = object(json(raw, 'Supervisor journal'), [
    'schemaVersion', 'guardSha256', 'intake', 'waits', 'actions',
  ], 'Supervisor journal');
  if (data.schemaVersion !== SCHEMA_VERSION || data.guardSha256 !== sha256(guardRaw) ||
      !Array.isArray(data.waits) || !Array.isArray(data.actions)) {
    throw new InvalidInput('Supervisor journal does not match the guard or supported format.');
  }
  const waits = data.waits.map(parseWait);
  const actions = data.actions.map(parseAction);
  validateHistory(waits, actions);
  return { state: {
    run: { ...key, runId: guard.runId }, executionSha256: guard.executionSha256,
    intake: validateReceipt(key, data.intake), waits, actions,
  }, raw, guardRaw };
}

function serialize(state: Journal, guardRaw: string): string {
  validateHistory(state.waits, state.actions);
  const raw = line({
    schemaVersion: SCHEMA_VERSION, guardSha256: sha256(guardRaw),
    intake: state.intake, waits: state.waits, actions: state.actions,
  });
  if (Buffer.byteLength(raw) > INPUT_LIMIT) throw new RecordError('Supervisor journal is too large.');
  return raw;
}

function requireEmptyTask(key: JournalKey): void {
  const entries = readdirSync(key.records);
  // The handoff lock inode alone carries no task state and can survive a
  // process killed before creating its intake.
  if (entries.some(name => name.startsWith(`${key.task}.`) && name !== `${key.task}.handoff.lock`)) {
    throw new RecordError('A task with existing records cannot activate the new supervisor journal.');
  }
}

/** Enter the new format only for a task with no legacy records at this location. */
export async function startJournal(input: StartInput): Promise<RunKey> {
  const key = validateKey(input);
  const intake = validateReceipt(key, input.intake ?? null);
  const executionSha256 = matches(input.executionSha256, shaPattern, 'execution digest');
  requireEmptyTask(key);
  return withTaskLock(key.records, key.task, () => {
    requireEmptyTask(key);
    const guard: Guard = {
      schemaVersion: SCHEMA_VERSION, format: FORMAT, recordsDir: key.records, task: key.task,
      intakeSha256: key.intakeSha256, runId: randomUUID(), executionSha256,
    };
    const run = { ...key, runId: guard.runId };
    const guardRaw = line(guard);
    const raw = serialize({ run, intake, executionSha256, waits: [], actions: [] }, guardRaw);

    // This is the legacy create-only intake path. Occupying it atomically
    // prevents legacy intake from claiming the same task, including a race
    // with legacy intake --record, which does not take the handoff lock.
    savePrivate(key.records, `${key.task}.intake.json`, guardRaw);
    savePrivate(key.records, journalName(key), raw);
    return run;
  });
}

/** Discover the durable run ID after restart without creating state. */
export function readJournal(input: JournalKey): Journal {
  return load(validateKey(input)).state;
}

// Only the selected supervisor can take ownership of a prepared native task.
// Both locks must be held. The original receipt remains byte-for-byte in
// the journal. Publish the legacy write barrier last, before any delivery.
export function claimPreparedTask(input: StartInput, runId: string): RunKey {
  const key = validateKey(input);
  const intake = validateReceipt(key, input.intake);
  const executionSha256 = matches(input.executionSha256, shaPattern, 'execution digest');
  const run = { ...key, runId: matches(runId, runPattern, 'supervisor ID') };
  if (!intake || readUnlinked(guardPath(key), 'Original intake') !== intake) {
    throw new InvalidInput('Prepared task was replaced.');
  }
  const guardRaw = line({ schemaVersion: SCHEMA_VERSION, format: FORMAT,
    recordsDir: key.records, task: key.task, intakeSha256: key.intakeSha256, runId, executionSha256 });
  const raw = serialize({ run, intake, executionSha256, waits: [], actions: [] }, guardRaw);
  const path = join(key.records, journalName(key));
  if (lstatSync(path, { throwIfNoEntry: false })) {
    if (readUnlinked(path, 'Prepared journal') !== raw) throw new InvalidInput('Previous journal differs.');
  } else {
    savePrivate(key.records, journalName(key), raw);
  }
  replacePrivate(guardPath(key), guardRaw, intake);
  return run;
}

async function update<T>(run: RunKey, edit: (journal: Journal) => T): Promise<T> {
  const key = validateKey(run);
  matches(run.runId, runPattern, 'supervisor ID');
  // Check the guard before taking a task lock, so a missing journal cannot
  // create a lock in a legacy task. Always check it again inside the lock.
  const path = guardPath(key);
  const initial = parseGuard(key, readUnlinked(path, 'Journal intake guard'));
  if (initial.runId !== run.runId) throw new InvalidInput('Supervisor ID does not match this task.');
  return withTaskLock(key.records, key.task, () => {
    const { state, raw, guardRaw } = load(key);
    if (state.run.runId !== run.runId || state.executionSha256 !== initial.executionSha256) {
      throw new InvalidInput('Journal run or execution changed before locking.');
    }
    const result = edit(state);
    const next = serialize(state, guardRaw);
    if (next !== raw) {
      if (readUnlinked(path, 'Journal intake guard') !== guardRaw) throw new InvalidInput('Journal guard changed.');
      replacePrivate(join(key.records, journalName(key)), next, raw);
    }
    return result;
  });
}

function requireAuthority(
  state: Journal, authorize: Authorize, target: ActionTarget, approval: Approval | null,
): void {
  const run = Object.freeze({ ...state.run, executionSha256: state.executionSha256 });
  if (authorize(Object.freeze({ ...target }), approval && Object.freeze({ ...approval }), run) !== true) {
    throw new InvalidInput('Action target or approval is no longer authorized.');
  }
}

function findAction(journal: Journal, id: string): Action {
  const action = journal.actions.find(item => item.id === id);
  if (!action) throw new InvalidInput('Unknown action in this supervisor run.');
  return action;
}

function hasPendingWait(state: Journal): boolean {
  const used = new Set(state.actions.map(action => action.approval?.waitingId));
  return state.waits.some(wait => !used.has(wait.id));
}

export function reserveAction(run: RunKey, seed: ActionSeed, authorize: Authorize): Promise<Action> {
  const actionSeed = validateSeed(object(seed, seedKeys, 'Action reservation'));
  return update(run, state => {
    requireAuthority(state, authorize, actionSeed.target, null);
    if (hasPendingWait(state) || state.waits.some(wait => wait.slot === actionSeed.slot)) {
      throw new InvalidInput('This action slot requires an explicit approval.');
    }
    const existing = state.actions.find(action => action.slot === actionSeed.slot);
    if (existing) {
      if (!sameSeed(existing, actionSeed)) throw new InvalidInput('Action slot already belongs to another target.');
      return existing;
    }
    const action: Action = { ...actionSeed, id: randomUUID(), approval: null, attempt: null };
    state.actions.push(action);
    return action;
  });
}

export function beginWait(run: RunKey, seed: ActionSeed): Promise<Wait> {
  const actionSeed = validateSeed(object(seed, seedKeys, 'Approval wait'));
  return update(run, state => {
    const existing = state.waits.find(wait => wait.slot === actionSeed.slot);
    if (existing) {
      if (!sameSeed(existing, actionSeed)) throw new InvalidInput('Wait slot already belongs to another target.');
      return existing;
    }
    if (hasPendingWait(state)) {
      throw new InvalidInput('A different approval is already pending.');
    }
    const wait: Wait = { ...actionSeed, id: randomUUID() };
    state.waits.push(wait);
    return wait;
  });
}

/** Persist the approved decision and its reserved follow-up in one replacement. */
export function acceptDecision(
  run: RunKey,
  input: Approval & { target: ActionTarget },
  authorize: Authorize,
): Promise<Action> {
  const approval: Approval = {
    waitingId: matches(input.waitingId, runPattern, 'wait ID'), decisionId: slug(input.decisionId, 'Decision ID'),
  };
  const target = validateTarget(input.target);
  return update(run, state => {
    const wait = state.waits.find(item => item.id === approval.waitingId);
    if (!wait || !sameTarget(wait.target, target)) throw new InvalidInput('Approval does not match the pending target.');
    requireAuthority(state, authorize, wait.target, approval);
    const existing = state.actions.find(item => item.approval?.waitingId === wait.id);
    if (existing) {
      if (existing.approval?.decisionId !== approval.decisionId) throw new InvalidInput('Wait already has a decision.');
      return existing;
    }
    const { slot, kind, retryOf } = wait;
    const action: Action = { slot, kind, target, retryOf, id: randomUUID(), approval, attempt: null };
    state.actions.push(action);
    return action;
  });
}

/** Only the caller that successfully records the first attempt can proceed to delivery. */
export function recordAttempt(run: RunKey, actionId: string, authorize: Authorize): Promise<Attempt> {
  return update(run, state => {
    const action = findAction(state, actionId);
    requireAuthority(state, authorize, action.target, action.approval);
    if (hasPendingWait(state)) throw new InvalidInput('A pending approval must be resolved before delivery.');
    if (action.attempt !== null) throw new RecordError('This action has already been attempted. Check existing evidence.');
    action.attempt = { id: randomUUID(), at: now(), result: null };
    return action.attempt;
  });
}

export function confirmAttempt(run: RunKey, actionId: string, attemptId: string, value: Result): Promise<Attempt> {
  const result = validateResult(value);
  return update(run, state => {
    const action = findAction(state, actionId);
    const attempt = action.attempt;
    if (!attempt || attempt.id !== attemptId) throw new InvalidInput('Result does not match the recorded attempt.');
    if (attempt.result && (attempt.result.status !== result.status || attempt.result.evidenceSha256 !== result.evidenceSha256)) {
      throw new RecordError('The attempt already has a different result.');
    }
    attempt.result = result;
    return attempt;
  });
}
