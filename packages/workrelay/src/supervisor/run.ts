import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { history } from '../core/feedback.js';
import { liveTool, liveTurn } from '../providers/agent.js';
import { Cancelled, CleanupUnconfirmed, ManagedProcess, TimedOut } from '../providers/process.js';
import { InvalidWorkspace, Validator } from '../providers/validator.js';
import { workerTurn } from '../providers/witness.js';
import { InvalidInput, json, line, object, present, readPrivate, savePrivate, sha256, type Fields } from '../storage/files.js';
import { acceptDecision, beginWait, confirmAttempt, recordAttempt, reserveAction, type ActionSeed, type Attempt } from '../storage/journal.js';
import { withSupervisorLock, withTaskLock } from '../storage/lock.js';
import type { SuperviseOptions } from './cli.js';
import { liveResult, prompt } from './context.js';
import {
  afterTurn, deliveryDecision, entryDecision, interpretJournal, nextAction, workerOutcomes, type TurnOutcome, type Worker,
} from './decision.js';
import { inspect, repairHead, type Decision } from './inspection.js';
import { readNotice, updateNotice } from './notice.js';
import { checkpoint, claimedSupervision, loadIntake, openTask, originalRequest, readSupervision, revocationFile, type Task } from './task.js';

export { loadIntake };
type Control = {
  opts: SuperviseOptions; task: Task; signal: AbortSignal; validator: Validator; runner: ManagedProcess;
  live: boolean; boundary: (name:string) => void;
};
type Repair = Extract<Decision, {action:'repair'}>;
function journalMode({task, opts, live}: Control) {
  return {verifyFirst:opts.verifyFirst, live, planSha256:task.plan.planSha256};
}

function journalFacts(ctx: Control) {
  return interpretJournal(ctx.task.checked(), journalMode(ctx));
}

function status(ctx: Control, state: string, reason: string | null = null, waitId?: string): Fields {
  return {...updateNotice(ctx.task.input, {state, reason, provider:ctx.opts.provider, ...journalFacts(ctx).status,
    waitId}), liveVerification:ctx.live};
}

// A provisional pass cannot seal the task. A failed early observation goes
// through the same verification and feedback code and consumes a repair slot.
async function converse(ctx: Control, id: string, text: string) {
  const {task, opts, runner, validator, boundary} = ctx;
  const {records, task:name} = task.input;
  let requested = false;
  let passingRevision: string | undefined;
  const result = await liveTurn(opts.provider, runner, task.workspace, text, async () => {
    if (requested) throw new InvalidInput('Duplicate live verification.');
    requested = true;
    status(ctx, 'verifying');
    const step = await inspect(task, validator, 'early-' + id, true, boundary);
    if (step.action === 'provisional') {
      passingRevision = step.revision;
      status(ctx, 'running');
      return line({action:'provisional'});
    }
    if (step.action !== 'repair' || await validator.revision() !== step.revision) {
      throw new InvalidInput('Early feedback was not authorized.');
    }
    status(ctx, 'repairing');
    const data = {...step.data, action:'repair', criteria:task.plan.criteria, notes:checkpoint(task.input)};
    return line(liveResult(data, task.workspace, opts.guidance));
  }, evidence => {
    if (evidence.stage === 'session' || evidence.stage === 'acknowledged') {
      savePrivate(records, name + '.live-' + id + '.' + evidence.stage + '.json', line(evidence));
    }
  },
  {onStart:(pid, group) => savePrivate(records, name + '.live-' + id + '.started.json', line({pid,group}))});
  return { result, passingRevision };
}

function turnFile(input: Task['input'], attempt: Attempt) {
  return input.task + '.turn-' + attempt.id + '.json';
}

// Only a new request can prepare a prompt or reserve an attempt.
async function deliver(ctx: Control, worker: Worker, repair?: Repair): Promise<TurnOutcome> {
  ctx.boundary('dispatch');
  const { task, opts, validator, signal } = ctx;
  const { input, run } = task;
  const { action, kind, live } = worker;
  if (signal.aborted) throw new Cancelled();
  if (kind === 'repair' && !repair) throw new InvalidInput('Missing repair context.');
  const packet = await withTaskLock(input.records, input.task, () => {
    task.checked();
    return {request:originalRequest(input, opts.request), notes:checkpoint(input), criteria:task.plan.criteria,
      failures:[], ...repair?.data};
  });
  const text = prompt(kind, packet, task.workspace, opts.guidance, live ? liveTool(opts.provider) : undefined);
  validator.checkIdentity();
  if (await validator.revision() !== action.target.revision) throw new InvalidInput('Dispatch target changed.');
  const attempt = await recordAttempt(run, action.id, target =>
    task.checked().run.runId === run.runId && isDeepStrictEqual(target, action.target) && opts.access === 'allowed');
  // The attempt ID only exists after reservation. Check for an existing result before sending.
  if (present(join(input.records, turnFile(input, attempt)))) return readTurn(ctx, action.id, attempt);
  return runAttempt(ctx, worker, attempt, text);
}

// A null prompt only checks the original worker's delivery records. It cannot launch a worker.
async function runAttempt(ctx: Control, worker: Worker, attempt: Attempt, text: string | null): Promise<TurnOutcome> {
  const { task, opts, validator, signal, boundary } = ctx;
  const { records, task:name } = task.input;
  const { action, kind, live } = worker;
  const file = turnFile(task.input, attempt);
  if (live && text === null) throw new InvalidInput('Cannot probe a live turn.');
  status(ctx, kind === 'repair' ? 'repairing' : kind === 'recover' ? 'restarting' : 'running');
  const spec = {records, task:name, workspace:task.workspace, attempt:attempt.id, provider:opts.provider, timeout:opts.timeout};
  const turn = live && text !== null ? await converse(ctx, attempt.id, text) :
    {result:await workerTurn(spec, text, signal), passingRevision:undefined};
  if (turn.result === 'unknown_delivery') return {result:turn.result};
  boundary('received');
  task.checked();
  const revision = await validator.revision();
  if (turn.passingRevision && turn.passingRevision !== revision) throw new InvalidInput('Provisional checkout changed.');
  savePrivate(records, file, line({attempt:attempt.id, result:turn.result, revision}));
  boundary('turn-saved');
  return readTurn(ctx, action.id, attempt);
}

async function readTurn(ctx: Control, actionId: string, attempt: Attempt): Promise<TurnOutcome> {
  const { task: {input, run}, validator } = ctx;
  const path = join(input.records, turnFile(input, attempt));
  const raw = readPrivate(path, 'Turn evidence');
  const evidence = object(json(raw, 'Turn evidence'), ['attempt','result','revision'], 'Turn evidence');
  const result = workerOutcomes.find(o => o === evidence.result);
  if (!result || evidence.attempt !== attempt.id || typeof evidence.revision !== 'string' ||
      evidence.revision !== await validator.revision()) throw new InvalidInput('Changed turn evidence.');
  await confirmAttempt(run, actionId, attempt.id, {
    status:result === 'completed' ? 'success' : 'failure', evidenceSha256:sha256(raw),
  });
  ctx.boundary('turn-confirmed');
  return {result, revision:evidence.revision};
}

function revoke(run: Task['run']) {
  const name = revocationFile(run);
  if (!present(join(run.records, name))) savePrivate(run.records, name, line({runId:run.runId}));
}

async function drive(ctx: Control): Promise<Fields> {
  const {task, opts, validator, boundary} = ctx;
  const {input, run, plan} = task;
  const target = async () => ({revision:await validator.revision(), planSha256:plan.planSha256});
  const authorize = () => opts.access === 'allowed' && task.checked().run.runId === run.runId;
  const bindTarget = async (seed: Pick<ActionSeed, 'slot' | 'kind'>): Promise<ActionSeed> =>
    ({...seed, target:await target(), retryOf:null});
  const revoked = revocationFile(run);
  const revocationExists = present(join(input.records, revoked));
  const entry = entryDecision(task.checked(), journalMode(ctx), opts, revocationExists);
  switch (entry.type) {
    case 'revoke':
      revoke(run);
      return status(ctx, 'needs_input', 'permission_denied');
    case 'initial-wait': {
      const wait = await beginWait(run, await bindTarget(entry.seed));
      return status(ctx, 'needs_input', 'approval_required', wait.id);
    }
    case 'stop':
      return status(ctx, entry.state, entry.reason, entry.waitId);
    case 'approve':
      await acceptDecision(run, {waitingId:entry.wait.id, decisionId:entry.decisionId, target:await target()}, authorize);
      boundary('approval');
      break;
    case 'initial':
      checkpoint(input);
      boundary('first');
      await reserveAction(run, await bindTarget(entry.seed), authorize);
      break;
  }

  while (true) {
    if (ctx.signal.aborted) throw new Cancelled();
    let step = nextAction(journalFacts(ctx));
    if (step.type === 'verify') {
      if (!step.check.attempt) status(ctx, 'verifying');
      const result = await inspect(task, validator, step.check.slot, false, boundary);
      step = nextAction(journalFacts(ctx), {checkId:step.check.id, result});
    }
    if (step.type === 'verified') {
      const {head, revision} = step.result;
      const prior = history(input, task.binding, task.pin);
      const reused = prior.length > 0 && repairHead(task, prior.length) === head && revision === head;
      return {...status(ctx, 'verified', 'verified'), ...(reused ? {reverifiedCommit:head} : {})};
    }
    if (step.type === 'stop') return status(ctx, step.state, step.reason, step.waitId);

    let worker: Worker;
    let repair: Repair | undefined;
    if (step.type === 'repair') {
      const action = await reserveAction(run, step.seed, authorize);
      worker = {kind:'repair', action, live:false};
      repair = step.result;
    } else if (step.type === 'worker') {
      worker = step.worker;
    } else {
      throw new InvalidInput('Missing verification result.');
    }

    const {attempt} = worker.action;
    const delivery = deliveryDecision(worker, !!attempt && present(join(input.records, turnFile(input, attempt))));
    let work: TurnOutcome;
    switch (delivery.type) {
      case 'read': work = await readTurn(ctx, worker.action.id, delivery.attempt); break;
      case 'probe': work = await runAttempt(ctx, worker, delivery.attempt, null); break;
      case 'unknown_delivery': work = {result:delivery.type}; break;
      case 'deliver': work = await deliver(ctx, worker, repair); break;
    }
    const followup = afterTurn(journalFacts(ctx), worker.action.id, work);
    switch (followup.type) {
      case 'stop':
        return status(ctx, followup.state, followup.reason, followup.waitId);
      case 'restart':
        await reserveAction(run, await bindTarget(followup.seed), authorize);
        break;
      case 'answer-wait': {
        const wait = await beginWait(run, followup.seed);
        return status(ctx, 'needs_input', 'needs_input', wait.id);
      }
      case 'check':
        await reserveAction(run, followup.seed, authorize);
        break;
    }
  }
}

export async function run(opts: SuperviseOptions, signal:AbortSignal, onStart:(live:boolean)=>void,
  boundary:(name:string)=>void = () => {}): Promise<Fields> {
  const input = loadIntake(opts.intake);
  const runner = new ManagedProcess(input.workspace.path, opts.timeout);
  const cancel = () => runner.cancel();
  signal.addEventListener('abort', cancel, {once:true});
  try {
    return await withSupervisorLock(input.records, input.task, async () => {
      const prior = readNotice(input);
      if (prior && prior.provider !== opts.provider) throw new InvalidInput('Provider changed.');
      // Withdrawing access from a claimed run must still work if the
      // original validator was removed. Never open a new run or dispatch here.
      if (opts.resume && opts.access === 'denied' && present(join(input.records, input.task + '.journal.json'))) {
        return withTaskLock(input.records, input.task, () => {
          if (loadIntake(opts.intake).sha256 !== input.sha256) throw new InvalidInput('Changed native task.');
          const {journal, mode, validatorPath} = claimedSupervision(input, opts.provider);
          if (validatorPath !== opts.validator) throw new InvalidInput('Validator path changed.');
          revoke(journal.run);
          onStart(mode.live);
          const {status} = interpretJournal(journal, mode);
          return {...updateNotice(input, {state:'needs_input', reason:'permission_denied', provider:opts.provider,
            ...status}), liveVerification:mode.live};
        });
      }
      // Reject a changed source before probing providers or reusing an old
      // verified notice. openTask checks again under the task lock.
      if (prior) {
        try {
          originalRequest(input, opts.request);
        } catch {
          return updateNotice(input, {
            state:'needs_input', reason:'binding_changed', provider:opts.provider,
            run:prior.run as string | null, restarts:prior.restarts as number, repairs:prior.repairs as number,
          });
        }
      }
      const validator = new Validator(input.workspace.path, opts.validator, runner);
      // Revocation must not probe a provider or replace a recorded live mode
      // with false. openTask still revalidates the complete binding under lock.
      const live = opts.access === 'denied'
        ? opts.resume && readSupervision(input).live === true
        : !opts.verifyFirst && await validator.liveEnabled(opts.provider, opts.live);
      const task = await openTask(input, opts, live);
      const ctx = {task, opts, signal, validator, runner, live, boundary};
      onStart(live);
      try {
        return await drive(ctx);
      } catch (error) {
        if (signal.aborted || error instanceof Cancelled) return status(ctx,'cancelled','cancelled');
        const reason = error instanceof TimedOut ? 'timeout' : error instanceof CleanupUnconfirmed ? 'unknown_delivery' :
          error instanceof InvalidWorkspace ? 'workspace_invalid' : 'validation_failed';
        return status(ctx,'needs_input',reason);
      }
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
