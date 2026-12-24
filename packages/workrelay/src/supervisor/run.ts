import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { history } from '../core/feedback.js';
import { liveTool, liveTurn, type Outcome } from '../providers/agent.js';
import { Cancelled, CleanupUnconfirmed, ManagedProcess, TimedOut } from '../providers/process.js';
import { InvalidWorkspace, Validator } from '../providers/validator.js';
import { workerTurn } from '../providers/witness.js';
import { InvalidInput, json, line, object, present, readPrivate, savePrivate, sha256, type Fields } from '../storage/files.js';
import { acceptDecision, beginWait, confirmAttempt, recordAttempt, reserveAction, type Action, type ActionSeed } from '../storage/journal.js';
import { withSupervisorLock, withTaskLock } from '../storage/lock.js';
import type { SuperviseOptions } from './cli.js';
import { liveResult, prompt } from './context.js';
import { inspect, repairHead, type Decision } from './inspection.js';
import { readNotice, updateNotice } from './notice.js';
import { checkpoint, loadIntake, openTask, originalRequest, type Task } from './task.js';

export { loadIntake };
type Control = {
  opts: SuperviseOptions; task: Task; signal: AbortSignal; validator: Validator; runner: ManagedProcess;
  live: boolean; boundary: (name:string) => void;
};
type Repair = Extract<Decision, {action:'repair'}>;
type WorkerOutcome = Outcome | 'timeout' | 'unknown_delivery';
const outcomes: WorkerOutcome[] = ['completed','cancelled','failed','needs_input','interrupted','timeout','unknown_delivery'];

function counts(task: Task) {
  const state = task.checked();
  const workers = state.actions.filter(a => a.kind !== 'verify');
  return {
    restarts: workers.filter(a => a.slot.startsWith('restart-') && a.attempt).length,
    repairs: workers.filter(a => a.kind === 'repair' && a.attempt).length +
      state.actions.filter(a => a.slot.startsWith('early-') && a.attempt?.result?.status === 'failure').length,
  };
}

function status(ctx: Control, state: string, reason: string | null = null, waitId?: string): Fields {
  const {task, opts, live} = ctx;
  const verified = task.checked().actions.filter(a => a.kind === 'verify' && !a.slot.startsWith('early-') && a.attempt?.result);
  return {...updateNotice(task.input, {state, reason, provider:opts.provider, ...counts(task),
    run:verified.at(-1)?.id ?? null, waitId}), liveVerification:live};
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
  }, evidence => savePrivate(records, name + '.live-' + id + '.' + evidence.stage + '.json', line(evidence)),
  {onStart:(pid, group) => savePrivate(records, name + '.live-' + id + '.started.json', line({pid,group}))});
  return { result, passingRevision };
}

async function deliver(ctx: Control, action: Action, repair?: Repair) {
  const { task, opts, validator, signal, boundary } = ctx;
  const { input, run } = task;
  const { task:name, records } = input;
  const recovering = action.slot.startsWith('restart-');
  const kind = recovering ? 'recover' : action.kind === 'repair' ? 'repair' : 'work';
  const live = ctx.live && kind !== 'repair';
  const fresh = !action.attempt;
  let text: string | null = null;
  if (fresh) {
    if (signal.aborted) throw new Cancelled();
    if (kind === 'repair' && !repair) throw new InvalidInput('Missing repair context.');
    if (recovering && counts(task).restarts >= 2) throw new InvalidInput('Restart limit.');
    const packet = await withTaskLock(records, name, () => {
      task.checked();
      return {request:originalRequest(input, opts.request), notes:checkpoint(input), criteria:task.plan.criteria,
        failures:[], ...repair?.data};
    });
    text = prompt(kind, packet, task.workspace, opts.guidance, live ? liveTool(opts.provider) : undefined);
    validator.checkIdentity();
    if (await validator.revision() !== action.target.revision) throw new InvalidInput('Dispatch target changed.');
  }
  const attempt = action.attempt ?? await recordAttempt(run, action.id, target =>
    task.checked().run.runId === run.runId && isDeepStrictEqual(target, action.target) && opts.access === 'allowed');
  const file = name + '.turn-' + attempt.id + '.json';
  const path = join(records, file);
  if (!present(path)) {
    if (attempt.result || (!fresh && live)) return {result:'unknown_delivery' as const};
    status(ctx, kind === 'repair' ? 'repairing' : recovering ? 'restarting' : 'running');
    const spec = {records, task:name, workspace:task.workspace, attempt:attempt.id, provider:opts.provider, timeout:opts.timeout};
    const turn = live ? await converse(ctx, attempt.id, text!) :
      {result:await workerTurn(spec, text, signal), passingRevision:undefined};
    if (turn.result === 'unknown_delivery') return {result:turn.result};
    boundary('received');
    task.checked();
    const revision = await validator.revision();
    if (turn.passingRevision && turn.passingRevision !== revision) throw new InvalidInput('Provisional checkout changed.');
    savePrivate(records, file, line({attempt:attempt.id, result:turn.result, revision}));
  }
  const raw = readPrivate(path, 'Turn evidence');
  const evidence = object(json(raw, 'Turn evidence'), ['attempt','result','revision'], 'Turn evidence');
  const result = outcomes.find(o => o === evidence.result);
  if (!result || evidence.attempt !== attempt.id || typeof evidence.revision !== 'string' ||
      evidence.revision !== await validator.revision()) throw new InvalidInput('Changed turn evidence.');
  await confirmAttempt(run, action.id, attempt.id, {
    status:result === 'completed' ? 'success' : 'failure', evidenceSha256:sha256(raw),
  });
  return {result, revision:evidence.revision};
}

async function drive(ctx: Control): Promise<Fields> {
  const {task, opts, validator, boundary} = ctx;
  const {input, run, plan} = task;
  const stop = (reason:string, waitId?:string) => status(ctx, 'needs_input', reason, waitId);
  const target = async () => ({revision:await validator.revision(), planSha256:plan.planSha256});
  const authorize = () => opts.access === 'allowed' && task.checked().run.runId === run.runId;
  const initial = (): ActionSeed['kind'] => opts.verifyFirst ? 'verify' : 'start';
  const state = task.checked();
  const waiting = state.waits.find(w => !state.actions.some(a => a.approval?.waitingId === w.id));
  const revoked = input.task + '.revoked-' + run.runId + '.json';
  if (opts.access === 'denied' || present(join(input.records, revoked))) {
    if (!present(join(input.records, revoked))) savePrivate(input.records, revoked, line({runId:run.runId}));
    return stop('permission_denied');
  }
  if (opts.access !== 'allowed' && !state.actions.length && !waiting) {
    const wait = await beginWait(run, {slot:opts.verifyFirst ? 'check-0' : 'initial', kind:initial(), target:await target(), retryOf:null});
    return stop('approval_required', wait.id);
  }
  if (waiting) {
    if (opts.access !== 'allowed' || opts.wait !== waiting.id || !opts.decision) {
      return stop(waiting.slot.startsWith('answer-') ? 'needs_input' : 'approval_required', waiting.id);
    }
    await acceptDecision(run, {waitingId:waiting.id, decisionId:opts.decision, target:await target()}, authorize);
    boundary('approval');
  } else if (opts.decision && !state.actions.some(a => a.approval?.waitingId === opts.wait && a.approval?.decisionId === opts.decision)) {
    throw new InvalidInput('Decision belongs to another wait.');
  }
  if (opts.access !== 'allowed') return stop('needs_input');
  // Position is derived from the last durable action. An early check belongs
  // to an existing turn, never a replacement for the post-exit verification.
  const actions = () => task.checked().actions.filter(a => !a.slot.startsWith('early-'));
  if (!actions().length) {
    checkpoint(input);
    boundary('first');
    await reserveAction(run, {slot:opts.verifyFirst ? 'check-0' : 'initial', kind:initial(), target:await target(), retryOf:null}, authorize);
  }
  while (true) {
    if (ctx.signal.aborted) throw new Cancelled();
    const all = actions();
    const last = all.at(-1)!;
    let current = last;
    let repair: Repair | undefined;
    if (last.kind === 'verify' || (last.kind === 'repair' && !last.attempt)) {
      const check = last.kind === 'verify' ? last : all.at(-2);
      if (!check || check.kind !== 'verify') throw new InvalidInput('Missing verification.');
      if (!check.attempt) status(ctx, 'verifying');
      const step = await inspect(task, validator, check.slot, false, boundary);
      if (step.action === 'verified') {
        const prior = history(input, task.binding, task.pin);
        const reused = prior.length > 0 && repairHead(task, prior.length) === step.head && step.revision === step.head;
        return {...status(ctx, 'verified', 'verified'), ...(reused ? {reverifiedCommit:step.head} : {})};
      }
      if (step.action !== 'repair') return stop(step.action === 'stop' ? step.reason : 'validation_failed');
      repair = step;
      current = await reserveAction(run, {slot:'repair-' + step.attempt, kind:'repair',
        target:{revision:step.revision, planSha256:plan.planSha256}, retryOf:null}, authorize);
    }
    const work = await deliver(ctx, current, repair);
    if (work.result === 'cancelled') return status(ctx,'cancelled','cancelled');
    if (work.result === 'interrupted') {
      const count = counts(task).restarts;
      if (count >= 2) return stop('restart_limit');
      await reserveAction(run, {slot:'restart-' + (count + 1), kind:'start', target:await target(), retryOf:null}, authorize);
      continue;
    }
    if (work.result === 'needs_input' && work.revision) {
      const wait = await beginWait(run, {slot:'answer-' + current.id, kind:'start',
        target:{revision:work.revision, planSha256:plan.planSha256}, retryOf:null});
      return stop('needs_input', wait.id);
    }
    if (work.result !== 'completed' || !work.revision) return stop(work.result === 'failed' ? 'agent_failed' : work.result);
    const turns = actions().filter(a => a.kind !== 'verify').length;
    await reserveAction(run, {slot:'check-' + turns, kind:'verify',
      target:{revision:work.revision, planSha256:plan.planSha256}, retryOf:null}, authorize);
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
      const live = !opts.verifyFirst && opts.access !== 'denied' && await validator.liveEnabled(opts.provider, opts.live);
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
