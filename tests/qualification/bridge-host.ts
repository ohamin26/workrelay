import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { InvalidInput, line } from '../../packages/workrelay/src/storage/files.js';
import type { Fields } from '../../packages/workrelay/src/storage/files.js';
import type { Criterion } from '../../packages/workrelay/src/core/intake.js';

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const replies = input[Symbol.asyncIterator]();
const outcomes = new Set(['completed', 'needs_input', 'interrupted', 'cancelled', 'failed']);
type Outcome = 'completed' | 'needs_input' | 'interrupted' | 'cancelled' | 'failed';
let interrupted = false;

export function hostSession(previouslyInterrupted: boolean) {
  interrupted = previouslyInterrupted;
}
export function closeHostSession() { input.close(); }

async function exchange(op: string, data: Fields = {}): Promise<unknown> {
  process.stdout.write(line({ op, data }));
  const reply = await replies.next();
  if (reply.done) throw new InvalidInput('The qualification host disconnected.');
  return JSON.parse(reply.value);
}

export async function prepareVerification(provisional: boolean): Promise<void> {
  const response = await exchange('prepare-verification', { provisional });
  if (response !== true) throw new InvalidInput('The qualification host did not prepare the verification.');
}

function finished(response: unknown): Outcome {
  if (typeof response !== 'string' || !outcomes.has(response)) throw new InvalidInput('Invalid model outcome.');
  return response as Outcome;
}

function packet(prompt: string): { stage: string; payload: Fields } {
  const raw = prompt.trimEnd().split('\n').at(-1);
  const data = JSON.parse(raw ?? 'null');
  if (!data || !['work', 'recover', 'repair'].includes(data.stage)) throw new InvalidInput('Invalid model packet.');
  const keys = ['criteria', 'notes', 'failures', 'guidance', 'regression', 'recheck', 'verifiedRepair'];
  const payload = Object.fromEntries(keys.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
  return { stage: data.stage, payload };
}

async function dispatch(prompt: string, verify?: () => Promise<string>): Promise<Outcome> {
  const { stage, payload } = packet(prompt);
  if (interrupted && stage === 'work') {
    // The benchmark host enters supervision only after it has observed the
    // first model interruption. Consume that outcome once without dispatch.
    interrupted = false;
    return 'interrupted';
  }
  let answer = await exchange(stage, payload);
  let observed = false;
  if (answer && typeof answer === 'object' && 'request' in answer && answer.request === 'verify') {
    if (!verify) throw new InvalidInput('Only the active live model may request verification.');
    await prepareVerification(true);
    observed = true;
    answer = await exchange('feedback', JSON.parse(await verify()));
  }
  const result = finished(answer);
  if (result === 'completed' && !observed && stage !== 'repair') await prepareVerification(false);
  return result;
}

export const liveTool = () => 'workrelay_verify';

export async function liveTurn(
  provider: string, _runner: unknown, _workspace: string, prompt: string, verify: () => Promise<string>,
) {
  if (provider !== 'codex') throw new InvalidInput('The qualification bridge requires the Codex host.');
  return dispatch(prompt, verify);
}

export async function workerTurn(spec: { provider: string }, prompt: string | null, signal: AbortSignal) {
  if (spec.provider !== 'codex') throw new InvalidInput('The qualification bridge requires the Codex host.');
  if (signal.aborted) return 'cancelled';
  if (prompt === null) return 'unknown_delivery';
  return dispatch(prompt);
}

export class InvalidWorkspace extends Error {}
export class Validator {
  private readonly identity: string;
  constructor(private readonly workspace: string, private readonly validator: string, _runner: unknown) {
    this.identity = this.binding();
  }

  private binding(): string {
    const file = this.validator;
    const location = relative(this.workspace, file);
    const stat = lstatSync(file, { bigint: true });
    if (!isAbsolute(file) || realpathSync(file) !== file || !location.startsWith('../') ||
        !stat.isFile() || stat.nlink !== 1n || (stat.mode & 0o777n) !== 0o700n || stat.uid !== BigInt(process.geteuid!())) {
      throw new InvalidInput('The qualification verifier binding is unsafe.');
    }
    const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
    return [String(stat.dev), String(stat.ino), sha256].join(':');
  }

  checkIdentity() {
    if (this.binding() !== this.identity) throw new InvalidInput('The qualification verifier changed.');
  }

  async liveEnabled(provider: string, mode: string) {
    this.checkIdentity();
    return provider === 'codex' && mode === 'on';
  }

  async revision() {
    const result = await exchange('revision');
    if (typeof result !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(result)) {
      throw new InvalidWorkspace('The qualification host returned an invalid revision.');
    }
    return result;
  }

  async verify(data: { run: string; criteria: Criterion[]; planSha256: string; provisional?: boolean }) {
    this.checkIdentity();
    const result = await exchange('verify', { run: data.run, provisional: data.provisional === true });
    this.checkIdentity();
    if (!result || typeof result !== 'object' || !('checks' in result) ||
        !('head' in result) || typeof result.head !== 'string' || !/^[0-9a-f]{40}$/.test(result.head) ||
        !('revision' in result) || typeof result.revision !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(result.revision)) {
      throw new InvalidInput('The qualification host returned an invalid verification result.');
    }
    return { checks: result.checks, revision: result.revision, head: result.head,
      ...('regression' in result ? { regression: result.regression } : {}) };
  }
}
