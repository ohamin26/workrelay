import { spawn, type ChildProcess } from 'node:child_process';
import { fstatSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { InvalidInput, line, RecordInTransition, slug } from '../storage/files.js';
import { features } from './context.js';
import { readNotice } from './notice.js';
import { loadIntake, run } from './run.js';

export interface SuperviseOptions {
  intake: string;
  request: string;
  provider: 'codex' | 'claude';
  validator: string;
  access: 'allowed' | 'denied' | 'needs_input';
  timeout: number;
  live: 'on' | 'auto' | 'off';
  verifyFirst: boolean;
  guidance: string[];
  resume: boolean;
  decision?: string;
  wait?: string;
}

type Reply = { code: number; stdout: string; stderr?: string };
type Launched = { state: 'launched'; pid: number; liveVerification: boolean };
const childFlag = '--workrelay-background-child';
const ack = 'workrelay_supervisor_started';
const diagnostic = 'Cannot start or inspect supervision. Check options, task lock, private files and validator.\n';
const usage = `Usage: node workrelay.cjs supervise run --intake RECEIPT --request ORIGINAL --provider codex|claude
       --validator ABSOLUTE_EXECUTABLE --access allowed|denied|needs_input
       [--verify-first] [--live-verification[=auto|on|off]] [--background] [--timeout SECONDS]
       [--repair-guidance causes,minimal,diagnostics|none]
       node workrelay.cjs supervise resume <same options> [--wait WAIT_ID --decision DECISION_ID]
       node workrelay.cjs supervise status --intake RECEIPT

Explicitly delegate a checkpointed native task. A trusted 0700 validator
receives the plan on stdin and returns the full JSON checks array.
A bare --live-verification means on. Forced live verification requires supported
isolation and stops before launch if unavailable. INT or TERM cancels active work.
`;

const withValue = new Set(['--intake', '--provider', '--request', '--validator', '--access',
  '--timeout', '--repair-guidance', '--decision', '--wait']);
const booleans = new Set(['--background', '--verify-first']);

function invalid(): never {
  throw new InvalidInput('Invalid supervisor options.');
}

function parse(args: string[]): Map<string, string | true> {
  const options = new Map<string, string | true>();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    const live = arg === '--live-verification' || arg.startsWith('--live-verification=');
    const key = live ? '--live-verification' : arg;
    if (options.has(key)) invalid();
    if (live) {
      const mode = arg === key ? 'on' : arg.slice(key.length + 1);
      if (!['on', 'auto', 'off'].includes(mode)) invalid();
      options.set(key, mode);
    } else if (booleans.has(key)) {
      options.set(key, true);
    } else {
      if (!withValue.has(key)) invalid();
      const value = args[++index];
      if (!value || value.startsWith('--')) invalid();
      options.set(key, value);
    }
  }
  return options;
}

function runOptions(options: Map<string, string | true>, resume: boolean): SuperviseOptions {
  const required = (key: string): string => {
    const found = options.get(key);
    if (typeof found !== 'string') invalid();
    return found;
  };
  const provider = required('--provider');
  if (provider !== 'codex' && provider !== 'claude') invalid();
  const access = required('--access');
  if (access !== 'allowed' && access !== 'denied' && access !== 'needs_input') invalid();
  const timeoutArg = (options.get('--timeout') ?? '1800') as string;
  if (!/^[\t-\r ]*\+?[0-9]+(?:_[0-9]+)*[\t-\r ]*$/.test(timeoutArg)) invalid();
  const timeout = Number(timeoutArg.replaceAll('_', ''));
  if (!Number.isSafeInteger(timeout) || timeout <= 0) invalid();
  const decision = options.get('--decision');
  const wait = options.get('--wait');
  if ((decision !== undefined || wait !== undefined) && (!resume || decision === undefined || wait === undefined)) {
    invalid();
  }
  return {
    intake: required('--intake'),
    request: required('--request'),
    provider,
    validator: required('--validator'),
    access,
    timeout,
    live: (options.get('--live-verification') ?? 'auto') as SuperviseOptions['live'],
    verifyFirst: options.has('--verify-first'),
    guidance: features(options.get('--repair-guidance') as string | undefined),
    resume,
    ...(decision === undefined ? {} : { decision: slug(decision, 'Decision id'), wait: slug(wait, 'Approval wait id') }),
  };
}

function waitForLaunch(child: ChildProcess, signal: AbortSignal): Promise<Launched> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      child.off('message', received);
      child.off('exit', failed);
      child.off('disconnect', failed);
      child.off('error', failed);
      signal.removeEventListener('abort', cancelled);
    }
    function failed() {
      cleanup();
      reject(new InvalidInput('Background supervisor did not acknowledge start.'));
    }
    function cancelled() {
      child.kill('SIGTERM');
      failed();
    }
    function received(data: unknown) {
      if (!data || typeof data !== 'object' || !('event' in data) || data.event !== ack ||
          !('liveVerification' in data) || typeof data.liveVerification !== 'boolean' || child.pid === undefined) {
        return;
      }
      cleanup();
      child.unref();
      child.channel?.unref();
      resolve({ state: 'launched', pid: child.pid, liveVerification: data.liveVerification });
    }
    child.on('message', received);
    child.once('exit', failed);
    child.once('disconnect', failed);
    child.once('error', failed);
    signal.addEventListener('abort', cancelled, { once: true });
    if (signal.aborted) cancelled();
  });
}

async function background(command: string, args: string[], signal: AbortSignal): Promise<Launched> {
  const entry = process.argv[1];
  if (!entry) invalid();
  const stderr = fstatSync(2);
  const child = spawn(process.execPath, [
    ...process.execArgv, entry, 'supervise', childFlag, command, ...args.filter(arg => arg !== '--background'),
  ], {
    detached: true,
    // Terminal and file redirects can receive decision events. A capture pipe
    // belongs to the launching CLI and must close when it returns.
    stdio: ['ignore', 'ignore', stderr.isFIFO() || stderr.isSocket() ? 'ignore' : 'inherit', 'ipc'],
  });
  return waitForLaunch(child, signal);
}

async function queryStatus(intake: string): Promise<Reply> {
  // Never take the writer's lock or reuse a partial read. Only this read-only
  // command can restart inspection when the journal or notice is published.
  for (let attempt = 0; ; attempt++) {
    try {
      const status = readNotice(loadIntake(intake));
      return { code: 0, stdout: line(status ?? { state: 'idle' }) };
    } catch (error) {
      if (!(error instanceof RecordInTransition) || attempt >= 2) throw error;
      await delay(5);
    }
  }
}

export async function supervise(args: string[]): Promise<Reply> {
  if (args.length === 1 && (args[0] === '-h' || args[0] === '--help')) return { code: 0, stdout: usage };
  const internal = args[0] === childFlag;
  const [command, ...flags] = internal ? args.slice(1) : args;
  try {
    if (internal && typeof process.send !== 'function') invalid();
    const options = parse(flags);
    const intake = options.get('--intake');
    if (typeof intake !== 'string') invalid();
    if (command === 'status' && !internal && options.size === 1) {
      return await queryStatus(intake);
    }
    if (command !== 'run' && command !== 'resume') invalid();

    const input = runOptions(options, command === 'resume');
    const cancel = new AbortController();
    const requestCancellation = () => cancel.abort();
    process.on('SIGINT', requestCancellation);
    process.on('SIGTERM', requestCancellation);
    try {
      if (options.has('--background')) {
        if (internal) invalid();
        return { code: 0, stdout: line(await background(command, flags, cancel.signal)) };
      }
      let acknowledged = false;
      const result = await run(input, cancel.signal, (liveVerification: boolean) => {
        if (!internal || acknowledged) return;
        acknowledged = true;
        process.send!({ event: ack, liveVerification }, error => {
          if (error) cancel.abort();
          if (process.connected) process.disconnect?.();
        });
      });
      const { notice: _notice, ...publicStatus } = result;
      return { code: result.state === 'verified' ? 0 : 1, stdout: line(publicStatus) };
    } finally {
      process.off('SIGINT', requestCancellation);
      process.off('SIGTERM', requestCancellation);
    }
  } catch {
    return { code: 64, stdout: '', stderr: diagnostic };
  } finally {
    if (internal && process.connected) process.disconnect?.();
  }
}
