import { spawn } from 'node:child_process';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseReceipt } from '../core/intake.js';
import { currentPlan } from '../core/plan.js';
import { validated } from '../core/route.js';
import { InvalidInput, json, line, object, ownedDirectory, present, readPrivate, savePrivate, sha256, slug } from '../storage/files.js';
import { readJournal } from '../storage/journal.js';
import { argv, outcome, type Outcome, type Provider } from './agent.js';
import { Delivery } from './delivery.js';
import { Cancelled, CleanupUnconfirmed, ManagedProcess, ProcessFailed, TimedOut } from './process.js';

type WorkerSpec = {
  records: string;
  task: string;
  workspace: string;
  attempt: string;
  provider: Provider;
  timeout: number;
};

type Locator = Pick<WorkerSpec, 'records' | 'task' | 'attempt'>;
type WorkerResult = Outcome | 'unknown_delivery' | 'timeout';
type Event = 'launch' | 'receipt' | 'started' | 'session' | 'ack' | 'finished' | 'cancel';
type Fingerprint = { dev: string; ino: string };

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const START_LIMIT_MS = 5000;
const FINISH_GRACE_MS = 3000;
const POLL_MS = 50;
const PROMPT_LIMIT = 8 * 1024 * 1024;
const MAX_TIMEOUT = Math.floor((2 ** 31 - 1) / 1000);
const RECORD_LIMIT = 8192;
const resultNames = new Set<unknown>(['completed', 'cancelled', 'interrupted', 'failed', 'needs_input', 'timeout']);

function invalid(): never {
  throw new InvalidInput('Cannot authenticate the private worker evidence.');
}

function uid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function whole(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function recordName({ task, attempt }: Locator, event: Event): string {
  return `${task}.worker-${attempt}.${event}.json`;
}

function pathFor(locator: Locator, event: Event): string {
  return join(locator.records, recordName(locator, event));
}

function locatorFor(records: unknown, task: unknown, attempt: unknown): Locator {
  if (typeof records !== 'string' || realpathSync(records) !== records || !uid(attempt)) return invalid();
  ownedDirectory(records);
  return { records, task: slug(task, 'Worker task'), attempt };
}

function specFor(value: unknown): WorkerSpec {
  const data = object(value, ['records', 'task', 'workspace', 'attempt', 'provider', 'timeout'], 'Worker binding');
  const locator = locatorFor(data.records, data.task, data.attempt);
  if (typeof data.workspace !== 'string' || realpathSync(data.workspace) !== data.workspace ||
      !statSync(data.workspace).isDirectory() ||
      (data.provider !== 'claude' && data.provider !== 'codex') || !whole(data.timeout, 1, MAX_TIMEOUT)) return invalid();
  const location = relative(data.workspace, locator.records);
  if (location !== '..' && !location.startsWith('../')) return invalid();
  return { ...locator, workspace: data.workspace, provider: data.provider, timeout: data.timeout };
}

function fingerprint(path: string): Fingerprint {
  const stat = statSync(path, { bigint: true });
  return { dev: String(stat.dev), ino: String(stat.ino) };
}

function sameDirectory(path: string, value: unknown): boolean {
  const pin = object(value, ['dev', 'ino'], 'Worker directory binding');
  const actual = fingerprint(path);
  return pin.dev === actual.dev && pin.ino === actual.ino;
}

function actionBinding(spec: WorkerSpec, pending: boolean) {
  const filename = spec.task + '.intake.json';
  const raw = readPrivate(join(spec.records, filename), 'Worker intake guard');
  const guard = object(json(raw, 'Worker intake guard'),
    ['schemaVersion', 'format', 'recordsDir', 'task', 'intakeSha256', 'runId', 'executionSha256'], 'Worker intake guard');
  if (typeof guard.intakeSha256 !== 'string') return invalid();
  const journal = readJournal({ records: spec.records, task: spec.task, intakeSha256: guard.intakeSha256 });
  const action = journal.actions.find(row => row.attempt?.id === spec.attempt);
  if (!action || action.kind === 'verify' || (pending && action.attempt?.result) || journal.intake === null) return invalid();
  const input = parseReceipt(journal.intake, spec.records, filename);
  const [execution, pin] = validated(input);
  if (pin !== journal.executionSha256 || execution.workspace !== spec.workspace ||
      execution.owner !== 'current-agent' || execution.method !== 'native' ||
      (pending && currentPlan(input).planSha256 !== action.target.planSha256)) return invalid();
  return { runId: journal.run.runId, actionId: action.id };
}

function dispatchGrant(spec: WorkerSpec) {
  const binding = actionBinding(spec, true);
  const created = Date.now();
  const raw = line({
    schemaVersion: 1, spec, ...binding, created,
    recordsPin: fingerprint(spec.records), workspacePin: fingerprint(spec.workspace),
  });
  savePrivate(spec.records, recordName(spec, 'launch'), raw);
  return { spec, digest: sha256(raw), created };
}

type Grant = ReturnType<typeof dispatchGrant>;

function readGrant(locator: Locator, pending: boolean): Grant {
  const raw = readPrivate(pathFor(locator, 'launch'), 'Worker launch grant', RECORD_LIMIT);
  const data = object(json(raw, 'Worker launch grant'), [
    'schemaVersion', 'spec', 'runId', 'actionId', 'created', 'recordsPin', 'workspacePin',
  ], 'Worker launch grant');
  const spec = specFor(data.spec);
  if (data.schemaVersion !== 1 || locator.records !== spec.records || locator.task !== spec.task ||
      locator.attempt !== spec.attempt || !whole(data.created, 1, Date.now()) ||
      !sameDirectory(spec.records, data.recordsPin) || !sameDirectory(spec.workspace, data.workspacePin)) return invalid();
  const binding = actionBinding(spec, pending);
  if (data.runId !== binding.runId || data.actionId !== binding.actionId) return invalid();
  return { spec, digest: sha256(raw), created: data.created };
}

function event(grant: Grant, name: Exclude<Event, 'launch'>, fields: object = {}): void {
  savePrivate(grant.spec.records, recordName(grant.spec, name), line({
    schemaVersion: 1, launch: grant.digest, ...fields,
  }));
}

function readEvent(grant: Grant, name: Exclude<Event, 'launch'>, fields: string[] = []) {
  const path = pathFor(grant.spec, name);
  if (!present(path)) return null;
  // savePrivate publishes the new name with link(2), then drops its temporary
  // name. Only the polling reader can observe this very short two-link window.
  // Wait for a single link without accepting a multi-link record as evidence.
  if ((name === 'finished' || name === 'receipt') && lstatSync(path).nlink === 2) return null;
  const raw = readPrivate(path, 'Worker ' + name + ' evidence', RECORD_LIMIT);
  const value = object(json(raw, 'Worker ' + name + ' evidence'), ['schemaVersion', 'launch', ...fields], 'Worker evidence');
  if (value.schemaVersion !== 1 || value.launch !== grant.digest) return invalid();
  return value;
}

async function readPrompt(): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > PROMPT_LIMIT + 4) return invalid();
    chunks.push(chunk);
  }
  const payload = Buffer.concat(chunks);
  if (payload.length <= 4 || payload.readUInt32BE() !== payload.length - 4) return invalid();
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload.subarray(4));
}

function launch(grant: Grant, prompt: string): void {
  const bytes = Buffer.from(prompt);
  if (!process.argv[1] || bytes.length === 0 || bytes.length > PROMPT_LIMIT) return invalid();
  const { records, task, attempt } = grant.spec;
  const child = spawn(process.execPath, [process.argv[1], '__witness', records, task, attempt], {
    detached: true, stdio: ['pipe', 'ignore', 'ignore'], cwd: records,
  });
  child.on('error', () => { /* Lack of durable evidence is treated as unknown delivery. */ });
  child.stdin.on('error', () => { /* A partial frame cannot be executed by the witness. */ });
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  child.stdin.end(Buffer.concat([size, bytes]));
  child.unref();
}

function providerEvidence(provider: Provider, delivery: Delivery) {
  function admit(value: unknown) {
    if (!uid(value) || (delivery.sessionId && delivery.sessionId !== value)) return invalid();
    if (delivery.sessionId === null) delivery.bind(value);
  }

  return {
    line(raw: string) {
      if (provider !== 'codex' || !raw.trim()) return;
      // Codex usage and tool events can contain fractional amounts. These
      // events are informational. The provider adapter validates the result.
      let row;
      try { row = JSON.parse(raw); } catch { return; }
      if (row?.type === 'thread.started') admit(row.thread_id);
      if (['item.started', 'item.updated', 'item.completed', 'turn.completed', 'turn.failed'].includes(row?.type)) {
        delivery.acknowledge();
      }
    },
    finish(stdout: string) {
      if (provider === 'claude' && stdout.trim()) {
        let row;
        try { row = JSON.parse(stdout); } catch { return; }
        if (row?.type === 'result' && row.session_id !== undefined) {
          admit(row.session_id);
          delivery.acknowledge();
        }
      }
    },
  };
}

/** Run in the detached process. The only executable comes from the selected provider adapter. */
export async function witnessMain(args: string[]): Promise<void> {
  if (args.length !== 3) return invalid();
  const locator = locatorFor(args[0], args[1], args[2]);
  const grant = readGrant(locator, true);
  // A late watcher may not accept a grant after the observer's launch window.
  const remaining = grant.created + START_LIMIT_MS - Date.now();
  if (remaining <= 0) return invalid();
  const frameTimeout = setTimeout(() => process.stdin.destroy(), remaining);
  let prompt: string;
  try { prompt = await readPrompt(); }
  finally { clearTimeout(frameTimeout); }
  if (Date.now() >= grant.created + START_LIMIT_MS || readGrant(locator, true).digest !== grant.digest) return invalid();

  // The create-only receipt is the dispatch fence. Simultaneous or stale
  // invocation of this internal command cannot start a second provider.
  event(grant, 'receipt', { watcher: process.pid });
  const runner = new ManagedProcess(grant.spec.workspace, grant.spec.timeout);
  const delivery = new Delivery(evidence => {
    if (evidence.stage === 'session' || evidence.stage === 'acknowledged') {
      event(grant, evidence.stage === 'session' ? 'session' : 'ack', { sessionId: evidence.sessionId });
    }
  });
  const provider = providerEvidence(grant.spec.provider, delivery);
  let started = false;
  let code: number | null = null;
  let signal: NodeJS.Signals | null = null;
  let result: WorkerResult = 'unknown_delivery';

  function checkCancel() {
    if (readEvent(grant, 'cancel')) runner.cancel();
  }
  // Fail closed if a cancellation record is malformed while a child is active.
  const monitor = setInterval(() => {
    try { checkCancel(); } catch { runner.cancel(); }
  }, POLL_MS);
  try {
    checkCancel();
    const observed = await runner.call(argv(grant.spec.provider), prompt, {
      onStart(worker: number, group: number) {
        event(grant, 'started', { worker, group });
        started = true;
      },
      onLine: provider.line,
      onInput: delivery.input,
      onExit: delivery.exit,
    });
    code = observed.code;
    signal = observed.signal;
    provider.finish(observed.stdout);
    result = outcome(grant.spec.provider, observed);
  } catch (error) {
    if (error instanceof CleanupUnconfirmed) return;
    if (error instanceof Cancelled) result = 'cancelled';
    else if (error instanceof TimedOut) result = 'timeout';
    else if (error instanceof ProcessFailed) result = 'failed';
    else return;
  } finally {
    clearInterval(monitor);
    delivery.finish();
  }
  event(grant, 'finished', { result, ...delivery.receipt(), started, code, signal });
}

function finalResult(grant: Grant, attached: boolean): WorkerResult | null {
  const end = readEvent(grant, 'finished', ['result', 'sessionId', 'acknowledged', 'started', 'code', 'signal']);
  if (!end) return null;
  const receipt = readEvent(grant, 'receipt', ['watcher']);
  const started = readEvent(grant, 'started', ['worker', 'group']);
  const session = readEvent(grant, 'session', ['sessionId']);
  const ack = readEvent(grant, 'ack', ['sessionId']);
  if (!whole(receipt?.watcher, 1) || !resultNames.has(end.result) || end.started !== Boolean(started) ||
      (started && ![started.worker, started.group].every(pid => whole(pid, 1))) ||
      (end.code !== null && !whole(end.code, 0, 255)) ||
      (end.signal !== null && (typeof end.signal !== 'string' || !/^SIG[A-Z0-9]+$/.test(end.signal))) ||
      (end.code !== null && end.signal !== null) ||
      end.sessionId !== (session?.sessionId ?? null) || (session && (!started || !uid(session.sessionId))) ||
      end.acknowledged !== Boolean(ack) ||
      (ack && (!uid(end.sessionId) || ack.sessionId !== end.sessionId))) return invalid();

  const result = end.result as WorkerResult;
  if ((result === 'completed' || result === 'needs_input') && !started) return invalid();
  if (result === 'completed' && (end.code !== 0 || end.signal !== null)) return invalid();
  // The process result is sufficient for an attached caller as before. A
  // restarted supervisor also needs the bound provider acknowledgement.
  if (!attached && !end.acknowledged &&
      (result === 'completed' || result === 'needs_input' || result === 'interrupted')) {
    return 'unknown_delivery';
  }
  return result;
}

/** Observe an existing attempt when prompt is null. Only a fresh caller may dispatch. */
export async function workerTurn(specification: WorkerSpec, prompt: string | null, signal: AbortSignal): Promise<WorkerResult> {
  const spec = specFor(specification);
  if (prompt === null && !present(pathFor(spec, 'launch'))) return 'unknown_delivery';
  const grant = prompt === null ? readGrant(spec, false) : dispatchGrant(spec);
  if (grant.spec.provider !== spec.provider || grant.spec.workspace !== spec.workspace || grant.spec.timeout !== spec.timeout) {
    return 'unknown_delivery';
  }
  function cancel() {
    if (readEvent(grant, 'cancel')) return;
    try { event(grant, 'cancel'); }
    catch (error) { if (!readEvent(grant, 'cancel')) throw error; }
  }
  if (prompt !== null) {
    if (signal.aborted) {
      cancel();
      return 'cancelled';
    }
    launch(grant, prompt);
  }

  const startBy = grant.created + START_LIMIT_MS;
  const finishBy = Math.max(0, startBy + spec.timeout * 1000 + FINISH_GRACE_MS - Date.now());
  const deadline = performance.now() + finishBy;
  const startDeadline = performance.now() + Math.max(0, startBy - Date.now());
  for (;;) {
    // Checking again after existence is observed catches private records
    // replaced while a detached provider was executing.
    const result = finalResult(grant, prompt !== null);
    if (result !== null) {
      if (readGrant(spec, false).digest !== grant.digest) return 'unknown_delivery';
      return result;
    }
    const receipt = readEvent(grant, 'receipt', ['watcher']);
    if ((receipt && !whole(receipt.watcher, 1)) || performance.now() >= deadline ||
        (!receipt && performance.now() >= startDeadline)) return 'unknown_delivery';
    if (signal.aborted) cancel();
    await delay(POLL_MS);
  }
}
