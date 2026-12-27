import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, type ChildProcess } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import type { Readable, Writable } from 'node:stream';

export class Cancelled extends Error {
  constructor() { super('Child process cancelled.'); }
}
export class TimedOut extends Error {
  constructor() { super('Child process timed out.'); }
}
export class Interrupted extends Error {
  constructor() { super('Child process interrupted.'); }
}
export class ProcessFailed extends Error {}
export { ProcessFailed as Failure };
export class CleanupUnconfirmed extends ProcessFailed {
  constructor() { super('Cannot confirm that the child process stopped.'); }
}

const OUTPUT_LIMIT = 8 * 1024 * 1024;
const WRITE_CHUNK = 16 * 1024;
const CLEANUP_GRACE_MS = 1000;
const MAX_TIMER_MS = 2_147_483_647;
const END_OF_OUTPUT = Symbol('End of child process output');

export type Exit = { code: number | null; signal: NodeJS.Signals | null };
type ProcessResult = Exit & { stdout: string; rawStdout: Buffer };
export type WriteObserver = (stage: 'attempted' | 'written') => void;
export type ProcessOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  onStart?: (pid: number, groupPid: number) => void;
  onLine?: (line: string) => void;
  onInput?: WriteObserver;
  onExit?: (exit: Exit) => void;
};
export interface Conversation {
  sendJson(value: unknown, onWrite?: WriteObserver): Promise<void>;
  readJson(): Promise<unknown>;
  closeInput(): void;
}

// A detached guard owns the process group. It reaps the provider before the
// owner stops the group. Keeping the guard alive pins the group identifier
// after provider exit. The guard's control pipe never reaches the provider.
const GUARD = String.raw`
const { spawn } = require('node:child_process');
const { closeSync, writeSync } = require('node:fs');
const { Socket } = require('node:net');
const commands = new Socket({ fd: 4, readable: true, writable: false });
const limit = 8 * 1024 * 1024;
let pending = Buffer.alloc(0);
let child, initialized = false, terminal = false, abandoned = false;
function killGroup() {
  try { process.kill(-process.pid, 'SIGKILL'); }
  catch { process.exit(75); }
}
function abandon() {
  abandoned = true;
  if (terminal || !child) return killGroup();
  stop();
  setTimeout(killGroup, 1000).unref();
}
function report(frame) {
  try {
    const bytes = Buffer.from(JSON.stringify(frame) + '\n');
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(3, bytes, offset, bytes.length - offset);
  } catch { abandon(); }
}
function stop() {
  if (terminal) return;
  if (child) child.kill('SIGKILL');
  else finish({ type: 'stopped' });
}
function finish(frame) {
  if (terminal) return;
  terminal = true;
  report(frame);
  if (abandoned) killGroup();
}
function handle(raw) {
  let command;
  try { command = JSON.parse(raw.toString('utf8')); }
  catch { return abandon(); }
  if (command.type === 'stop') return stop();
  if (initialized || terminal || command.type !== 'start') return abandon();
  initialized = true;
  const [binary, ...args] = command.argv;
  try {
    child = spawn(binary, args, { env: command.env, stdio: [0, 1, 'ignore'], shell: false });
  } catch { return finish({ type: 'spawn-error' }); }
  child.once('spawn', () => {
    // The provider now owns these descriptors. Keeping a copy here would
    // hide EOF and could leave the owner waiting on an unwritable stdin.
    closeSync(0);
    closeSync(1);
    report({ type: 'start', pid: child.pid });
  });
  child.once('error', () => finish({ type: 'spawn-error' }));
  child.once('exit', (code, signal) => finish({ type: 'exit', code, signal }));
}
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(signal, abandon);
commands.on('data', bytes => {
  pending = Buffer.concat([pending, bytes]);
  if (pending.length > limit) return abandon();
  let newline;
  while ((newline = pending.indexOf(10)) !== -1) {
    const line = pending.subarray(0, newline);
    pending = pending.subarray(newline + 1);
    handle(line);
  }
});
commands.on('error', abandon);
commands.on('end', abandon);
`;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function failed(): ProcessFailed {
  return new ProcessFailed('Could not execute or communicate with the child process.');
}

function decodeLine(bytes: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ProcessFailed('Invalid child process response.'); }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseFrame(bytes: Buffer): Record<string, unknown> {
  let result: unknown;
  try {
    const raw = decodeLine(bytes);
    result = JSON.parse(raw);
    // JSON.parse drops duplicate keys. Scan the valid token stream before
    // interpreting any frame so request and response fields are unambiguous.
    const keys: Set<string>[] = [];
    for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
      const token = match[0];
      if (token === '{' || token === '[') keys.push(new Set());
      else if (token === '}' || token === ']') keys.pop();
      else if (/^[ \t\r\n]*:/.test(raw.slice(match.index + token.length))) {
        const key: string = JSON.parse(token);
        const objectKeys = keys.at(-1);
        if (!objectKeys || objectKeys.has(key)) throw failed();
        objectKeys.add(key);
      }
    }
  } catch {
    throw new ProcessFailed('Invalid child process response.');
  }
  if (!isObject(result)) throw new ProcessFailed('Expected a JSON object from the child process.');
  return result;
}

class Lines {
  private chunks: Buffer[] = [];
  private start = 0;
  private startOffset = 0;
  private scan = 0;
  private scanOffset = 0;

  append(bytes: Buffer): void { this.chunks.push(bytes); }

  take(): Buffer | undefined {
    while (this.scan < this.chunks.length) {
      const chunk = this.chunks[this.scan]!;
      const end = chunk.indexOf(10, this.scanOffset);
      if (end === -1) {
        this.scan++;
        this.scanOffset = 0;
        continue;
      }
      const line = this.start === this.scan ? chunk.subarray(this.startOffset, end) :
        Buffer.concat([this.chunks[this.start]!.subarray(this.startOffset),
          ...this.chunks.slice(this.start + 1, this.scan), chunk.subarray(0, end)]);
      if (end + 1 === chunk.length) {
        this.scan++;
        this.scanOffset = 0;
      } else {
        this.scanOffset = end + 1;
      }
      this.start = this.scan;
      this.startOffset = this.scanOffset;
      return line;
    }
    return undefined;
  }
}

function abnormal(exit: Exit | undefined): Error {
  if (exit?.signal === 'SIGINT' || exit?.code === 130) return new Cancelled();
  if (exit?.signal === 'SIGHUP' || exit?.signal === 'SIGTERM' || exit?.signal === 'SIGKILL' || exit?.code === 143) {
    return new Interrupted();
  }
  return new ProcessFailed('Child process ended the conversation.');
}

class Child {
  private guard: ChildProcess;
  private input: Writable;
  private output: Readable;
  private messages: Readable;
  private control: Writable;
  private groupPid: number | undefined;
  private ready = false;
  private stopped = false;
  private guardEnded = false;
  private outputEnded = false;
  private inputClosed = false;
  private controlBuffer = Buffer.alloc(0);
  private received = 0;
  private result: Exit | undefined;
  private error: Error | undefined;
  private stopping = false;
  private groupKilled = false;
  private pulse = deferred<void>();
  private failure = deferred<Error>();
  private chunks: Buffer[] = [];
  private lines: Lines | undefined;
  private observations: Lines | undefined;

  constructor(workspace: string, argv: string[], private options: ProcessOptions, interactive: boolean) {
    let setup: string;
    try { setup = JSON.stringify({ type: 'start', argv, env: options.env ?? process.env }) + '\n'; }
    catch { throw failed(); }
    if (Buffer.byteLength(setup) > OUTPUT_LIMIT) throw new ProcessFailed('Child process input exceeded the limit.');
    try {
      this.guard = spawn(process.execPath, ['-e', GUARD], {
        cwd: options.cwd ?? workspace, env: {}, detached: true, shell: false,
        stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe'],
      });
    } catch { throw failed(); }
    this.groupPid = this.guard.pid;
    this.input = this.guard.stdin!;
    this.output = this.guard.stdout!;
    this.messages = this.guard.stdio[3] as Readable;
    this.control = this.guard.stdio[4] as Writable;
    if (interactive) this.lines = new Lines();
    if (options.onLine) this.observations = new Lines();
    this.guard.once('error', () => { this.guardEnded = true; this.abort(failed()); this.notify(); });
    this.guard.once('exit', () => {
      this.guardEnded = true;
      if (!this.stopped && !this.stopping) this.abort(new CleanupUnconfirmed());
      this.notify();
    });
    this.input.on('error', error => {
      if (!inputEnded(error)) this.abort(failed());
    });
    this.output.on('error', () => this.abort(failed()));
    this.output.on('data', (bytes: Buffer) => this.receive(bytes, interactive));
    this.output.on('end', () => { this.outputEnded = true; this.notify(); });
    this.control.on('error', () => { if (!this.stopping) this.abort(failed()); });
    this.messages.on('error', () => this.abort(failed()));
    this.messages.on('data', (bytes: Buffer) => this.receiveControl(bytes));
    this.messages.on('end', () => { if (!this.stopped && !this.stopping) this.abort(new CleanupUnconfirmed()); });
    this.control.write(setup);
  }

  private notify(): void {
    this.pulse.resolve();
    this.pulse = deferred<void>();
  }

  abort(error: Error): void {
    if (this.error) return;
    this.error = error;
    this.failure.resolve(error);
    this.notify();
  }

  async race<T>(promise: Promise<T>): Promise<T> {
    if (this.error) throw this.error;
    return Promise.race([promise, this.failure.promise.then(error => { throw error; })]);
  }

  private async wait<T>(condition: () => T | undefined): Promise<T> {
    for (;;) {
      if (this.error) throw this.error;
      const ready = condition();
      if (ready !== undefined) return ready;
      await this.pulse.promise;
    }
  }

  private receive(bytes: Buffer, interactive: boolean): void {
    if (this.error) return;
    this.received += bytes.length;
    if (this.received > OUTPUT_LIMIT) {
      this.abort(new ProcessFailed('Child process output exceeded the limit.'));
      return;
    }
    if (interactive) this.lines!.append(bytes);
    else this.chunks.push(bytes);
    this.observations?.append(bytes);
    this.emitLines();
    this.notify();
  }

  private emitLines(): void {
    if (!this.ready || !this.observations || !this.options.onLine) return;
    try {
      for (let line = this.observations.take(); line !== undefined; line = this.observations.take()) {
        this.options.onLine(decodeLine(line));
      }
    } catch (error) { this.abort(error instanceof Error ? error : failed()); }
  }

  private receiveControl(bytes: Buffer): void {
    this.controlBuffer = Buffer.concat([this.controlBuffer, bytes]);
    if (this.controlBuffer.length > 2048) { this.abort(failed()); return; }
    let newline: number;
    while ((newline = this.controlBuffer.indexOf(10)) !== -1) {
      const line = this.controlBuffer.subarray(0, newline);
      this.controlBuffer = this.controlBuffer.subarray(newline + 1);
      try {
        const frame = parseFrame(line);
        if (frame.type === 'start' && !this.ready && !this.stopped && typeof frame.pid === 'number' &&
            Number.isSafeInteger(frame.pid) && frame.pid > 0 && this.groupPid) {
          this.ready = true;
          this.options.onStart?.(frame.pid, this.groupPid);
          this.emitLines();
        } else if (frame.type === 'exit' && this.ready && !this.stopped) {
          const { code, signal } = frame as Exit;
          if (!((Number.isSafeInteger(code) && signal === null) || (code === null && typeof signal === 'string'))) {
            throw failed();
          }
          this.result = { code, signal };
          this.stopped = true;
          this.killGroup();
          this.options.onExit?.({ code, signal });
        } else if (frame.type === 'spawn-error' && !this.ready && !this.stopped) {
          this.stopped = true;
          this.abort(failed());
        } else if (frame.type === 'stopped' && this.stopping && !this.ready && !this.stopped) {
          this.stopped = true;
        } else {
          throw failed();
        }
      } catch (error) { this.abort(error instanceof Error ? error : failed()); }
      this.notify();
    }
  }

  private killGroup(): void {
    if (!this.groupPid || this.groupKilled || this.guardEnded) return;
    try {
      process.kill(-this.groupPid, 'SIGKILL');
      this.groupKilled = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') this.abort(new CleanupUnconfirmed());
    }
  }

  async started(): Promise<void> {
    await this.wait(() => this.ready ? true : undefined);
  }

  closeInput(): void {
    if (this.inputClosed) return;
    this.inputClosed = true;
    this.input.end();
  }

  private async write(bytes: Buffer, observe?: WriteObserver): Promise<boolean> {
    for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK) {
      if (this.inputClosed || this.input.destroyed || this.stopped) return false;
      if (offset === 0) observe?.('attempted');
      const written = deferred<Error | null>();
      this.input.write(bytes.subarray(offset, offset + WRITE_CHUNK), error => written.resolve(error ?? null));
      const error = await this.race(written.promise);
      if (error) {
        if (inputEnded(error)) return false;
        throw failed();
      }
    }
    if (bytes.length) observe?.('written');
    return true;
  }

  async run(input: Buffer): Promise<ProcessResult> {
    await this.started();
    await this.write(input, this.options.onInput);
    this.closeInput();
    const exit = await this.wait(() => this.outputEnded ? this.result : undefined);
    const rawStdout = Buffer.concat(this.chunks, this.received);
    return { ...exit, stdout: rawStdout.toString('utf8'), rawStdout };
  }

  conversation(): Conversation {
    return {
      sendJson: async (value, onWrite) => {
        if (!isObject(value)) throw new ProcessFailed('Expected a JSON object.');
        let raw: string;
        try { raw = JSON.stringify(value); }
        catch { throw new ProcessFailed('Invalid child process input.'); }
        if (typeof raw !== 'string' || !raw.startsWith('{')) throw new ProcessFailed('Invalid child process input.');
        const bytes = Buffer.from(raw + '\n');
        if (bytes.length > OUTPUT_LIMIT) throw new ProcessFailed('Child process input exceeded the limit.');
        if (!await this.write(bytes, onWrite)) {
          // Allow the independent control pipe to deliver the cause of a
          // closed provider stdin before reporting an unclassified failure.
          await this.waitForExitOrGrace();
          throw abnormal(this.result);
        }
      },
      readJson: async () => {
        const line = await this.wait<Buffer | typeof END_OF_OUTPUT>(() =>
          this.lines!.take() ?? (this.outputEnded ? END_OF_OUTPUT : undefined));
        if (line !== END_OF_OUTPUT) return parseFrame(line);
        await this.waitForExitOrGrace();
        throw abnormal(this.result);
      },
      closeInput: () => this.closeInput(),
    };
  }

  private async waitForExitOrGrace(): Promise<void> {
    await this.race(this.until(() => this.stopped || this.guardEnded, 50));
  }

  async finishConversation(): Promise<void> {
    if (this.error) throw this.error;
    if (this.outputEnded && !this.stopped) await this.waitForExitOrGrace();
    if (this.result && this.result.code !== 0) throw abnormal(this.result);
  }

  private async until(condition: () => boolean, limitMs: number): Promise<boolean> {
    const deadline = performance.now() + limitMs;
    while (!condition()) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) return false;
      const timer = deferred<void>();
      const handle = setTimeout(timer.resolve, remaining);
      try { await Promise.race([this.pulse.promise, timer.promise]); }
      finally { clearTimeout(handle); }
    }
    return true;
  }

  async cleanup(): Promise<void> {
    this.stopping = true;
    if (!this.stopped && !this.guardEnded) {
      this.control.write('{"type":"stop"}\n');
      await this.until(() => this.stopped || this.guardEnded, CLEANUP_GRACE_MS);
    }
    this.killGroup();
    this.input.destroy();
    this.output.destroy();
    this.messages.destroy();
    this.control.destroy();
    const reaped = await this.until(() => this.guardEnded, CLEANUP_GRACE_MS);
    if (!reaped || (this.groupPid && (!this.stopped || !this.groupKilled))) throw new CleanupUnconfirmed();
  }
}

function inputEnded(error: Error): boolean {
  return ['EPIPE', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END', 'ECONNRESET']
    .includes((error as NodeJS.ErrnoException).code ?? '');
}

export class ManagedProcess {
  private deadline = new AsyncLocalStorage<number>();
  private active = new Set<Child>();
  private cancelledLatch = false;

  constructor(private workspace: string, private timeoutSeconds = 1800) {
    if (typeof timeoutSeconds !== 'number' || !Number.isFinite(timeoutSeconds * 1000) || timeoutSeconds <= 0) {
      throw new ProcessFailed('Invalid child process timeout.');
    }
  }

  get cancelled(): boolean { return this.cancelledLatch; }

  cancel(): void {
    this.cancelledLatch = true;
    for (const child of this.active) child.abort(new Cancelled());
  }

  checkDeadline(): void {
    if (this.cancelled) throw new Cancelled();
    const deadline = this.deadline.getStore();
    if (deadline !== undefined && deadline <= performance.now()) throw new TimedOut();
  }

  private async withChild<T>(
    argv: string[], options: ProcessOptions, interactive: boolean, action: (child: Child) => Promise<T>,
  ): Promise<T> {
    if (!Array.isArray(argv) || !argv.length || !argv[0] ||
        !argv.every(arg => typeof arg === 'string' && !arg.includes('\0'))) {
      throw new ProcessFailed('Expected an executable and arguments.');
    }
    this.checkDeadline();
    const deadline = Math.min(performance.now() + this.timeoutSeconds * 1000, this.deadline.getStore() ?? Infinity);
    const child = new Child(this.workspace, argv, options, interactive);
    this.active.add(child);
    let timer: NodeJS.Timeout;
    const applyDeadline = () => {
      const remaining = deadline - performance.now();
      if (remaining <= 0) child.abort(new TimedOut());
      else timer = setTimeout(applyDeadline, Math.min(remaining, MAX_TIMER_MS));
    };
    timer = setTimeout(applyDeadline, Math.min(Math.max(0, deadline - performance.now()), MAX_TIMER_MS));
    try {
      return await this.deadline.run(deadline, () => child.race(action(child)));
    } finally {
      clearTimeout(timer);
      try { await child.cleanup(); }
      finally { this.active.delete(child); }
    }
  }

  async call(argv: string[], input: string | Buffer, options: ProcessOptions = {}): Promise<ProcessResult> {
    if (typeof input !== 'string' && !Buffer.isBuffer(input)) throw new ProcessFailed('Expected process input.');
    if (Buffer.byteLength(input) > OUTPUT_LIMIT) throw new ProcessFailed('Child process input exceeded the limit.');
    const bytes = typeof input === 'string' ? Buffer.from(input) : input;
    return this.withChild(argv, options, false, child => child.run(bytes));
  }

  async converse<T>(argv: string[], callback: (io: Conversation) => Promise<T>, options: ProcessOptions = {}): Promise<T> {
    return this.withChild(argv, options, true, async child => {
      await child.started();
      const result = await callback(child.conversation());
      this.checkDeadline();
      await child.finishConversation();
      return result;
    });
  }
}
