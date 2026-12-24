import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync,
  readSync, renameSync, unlinkSync, writeFileSync, type BigIntStats,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { withTaskLock } from './lock.js';

export class InvalidInput extends Error {}
// A reader raced an atomic publication. Still fail closed unless the caller
// explicitly starts a fresh, read-only inspection.
export class RecordInTransition extends InvalidInput {}
export class RecordError extends Error {}
export type Fields = Record<string, unknown>;
export const INPUT_LIMIT = 1024 * 1024;
declare const WORKRELAY_BUILD_VERSION: string;
export const SKILL_VERSION = WORKRELAY_BUILD_VERSION;
export const sha256 = (raw: string | Buffer) => createHash('sha256').update(raw).digest('hex');
export const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
export const line = (value: unknown) => JSON.stringify(value) + '\n';
export const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export function recordedTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.length !== 20) return null;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().replace('.000Z', 'Z') === value ? stamp : null;
}

// JSON.parse checks all syntax, but drops duplicate keys and coerces 1.0 to 1.
// Inspect the original tokens before any field can authorize a write.
export function json(raw: string, label: string): unknown {
  const bad = new InvalidInput(label + ' must be valid JSON without duplicate keys.');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw bad; }
  const stack: Set<string>[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\]]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g;
  for (const match of raw.matchAll(tokens)) {
    const token = match[0];
    if (token === '{' || token === '[') {
      if (stack.length >= 100) throw bad;
      stack.push(new Set());
    } else if (token === '}' || token === ']') {
      stack.pop();
    } else if (token.startsWith('"')) {
      const text: string = JSON.parse(token);
      if (/[\uD800-\uDFFF]/u.test(text)) throw bad;
      let end = match.index + token.length;
      while (end < raw.length && /\s/.test(raw.charAt(end))) end++;
      if (raw[end] === ':') {
        const keys = stack.at(-1);
        if (!keys || keys.has(text)) throw bad;
        keys.add(text);
      }
    } else if (!/^-?\d+$/.test(token) || !Number.isSafeInteger(Number(token))) {
      throw bad;
    }
  }
  return result;
}

export function object(value: unknown, required: string[], label: string, optional: string[] = []): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !required.every(k => Object.hasOwn(value, k)) ||
      !Object.keys(value).every(k => required.includes(k) || optional.includes(k))) {
    throw new InvalidInput(label + ' has missing or unsupported fields.');
  }
  return value as Fields;
}

export function slug(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    throw new InvalidInput(label + ' must be a lowercase slug (at most 64 characters).');
  }
  return value;
}
export function version(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(value)) {
    throw new InvalidInput(label + ' must be a version identifier.');
  }
  return value;
}
// Match Ruby String#strip. Non-ASCII spaces are part of a request's bytes.
const nonblank = (s: string) => /[^\x00\t-\r ]/.test(s);
export function descriptiveText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !nonblank(value) || /\p{Cc}/u.test(value)) {
    throw new InvalidInput(label + ' must be nonempty text without control characters.');
  }
  return value;
}
export function privateText(value: unknown, label: string, allowBlank = false): string {
  if (typeof value !== 'string' || (!allowBlank && !nonblank(value)) || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/.test(value)) {
    throw new InvalidInput(label + ' must be text' + (allowBlank ? '' : ' and must not be empty') + '.');
  }
  return value;
}

export function present(path: string): boolean {
  return !!lstatSync(path, { throwIfNoEntry: false });
}
const owned = (s: BigIntStats) => !!process.geteuid && BigInt(process.geteuid()) === s.uid;
const same = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
const stat = (path: string) => lstatSync(path, { bigint: true });
const privateFile = (s: BigIntStats) => s.isFile() && owned(s) && (s.mode & 0o777n) === 0o600n && s.nlink === 1n;
export function ownedDirectory(path: string): BigIntStats {
  const s = stat(path);
  if (!s.isDirectory() || !owned(s) || (s.mode & 0o022n) !== 0n) {
    throw new InvalidInput('Records directory must be user-owned and not writable by others.');
  }
  return s;
}

export function boundedUtf8(fd: number, limit: number, label: string): string {
  const buffer = Buffer.allocUnsafe(limit + 1);
  let used = 0;
  while (used <= limit) {
    const count = readSync(fd, buffer, used, limit + 1 - used, null);
    if (!count) break;
    used += count;
  }
  if (used > limit) throw new InvalidInput(label + ' is too large (maximum ' + limit + ' bytes).');
  let text = '';
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, used)); }
  catch { /* invalid encoding is reported without any private input */ }
  if (!nonblank(text) || text.includes('\0')) throw new InvalidInput(label + ' must be nonempty UTF-8 text.');
  return text;
}

function readChecked<T>(path: string, label: string, restricted: boolean, read: (fd: number) => T): T {
  const check = restricted ? privateFile : (s: BigIntStats) => s.isFile();
  try {
    const original = stat(path);
    if (!check(original)) throw new InvalidInput(label + (restricted
      ? ' must be a user-owned regular file with mode 0600.' : ' must be a regular file, not a symlink.'));
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = fstatSync(fd, { bigint: true });
      if (!same(before, original) || (restricted && before.nlink === 0n)) {
        throw new RecordInTransition(label + ' changed while opening it.');
      }
      if (!check(before)) throw new InvalidInput(label + ' changed while opening it.');
      const data = read(fd);
      const after = stat(path);
      if (!same(before, after)) throw new RecordInTransition(label + ' changed while reading it.');
      if (!check(after) || before.ctimeNs !== after.ctimeNs) {
        throw new InvalidInput(label + ' changed while reading it.');
      }
      return data;
    } finally { closeSync(fd); }
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('Cannot read ' + label.toLowerCase() + ' as a ' + (restricted ? 'private ' : '') + 'regular file.');
  }
}

export const readRegular = (path: string, limit: number, label: string) =>
  readChecked(path, label, false, fd => boundedUtf8(fd, limit, label));
export const readPrivate = (path: string, label: string, limit = INPUT_LIMIT) =>
  readChecked(path, label, true, fd => boundedUtf8(fd, limit, label));
export const hashPrivate = (path: string, label: string) => readChecked(path, label, true, fd => {
  const hash = createHash('sha256');
  const buf = Buffer.allocUnsafe(65536);
  for (;;) {
    const n = readSync(fd, buf, 0, buf.length, null);
    if (!n) return hash.digest('hex');
    hash.update(buf.subarray(0, n));
  }
});

function commit(records: string, filename: string, data: string, expected?: string): void {
  if (!filename || filename !== basename(filename) || filename === '.' || filename === '..') {
    throw new RecordError('Invalid private record name.');
  }
  const target = join(records, filename);
  const tmp = join(records, '.workrelay-' + randomUUID());
  const original = ownedDirectory(records);
  const previous = expected === undefined ? null : stat(target);
  const dir = openSync(records, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    if (!same(original, fstatSync(dir, { bigint: true }))) throw new RecordError('Records directory changed.');
    const fd = openSync(tmp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    let published = false;
    const created = fstatSync(fd, { bigint: true });
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, data);
      fsyncSync(fd);
      const opened = fstatSync(fd, { bigint: true });
      if (!privateFile(opened) || !same(opened, stat(tmp)) || !same(original, ownedDirectory(records))) {
        throw new RecordError('Private record path changed.');
      }
      if (previous) {
        if (readPrivate(target, 'Previous record', Math.max(INPUT_LIMIT, Buffer.byteLength(expected!))) !== expected ||
            !same(previous, stat(target))) throw new RecordError('The previous record changed.');
        renameSync(tmp, target);
      } else {
        linkSync(tmp, target);
        unlinkSync(tmp);
      }
      published = true;
      fsyncSync(dir);
    } finally {
      closeSync(fd);
      if (!published && same(original, stat(records)) && present(tmp) && same(created, stat(tmp))) unlinkSync(tmp);
    }
  } finally { closeSync(dir); }
}

export function savePrivate(records: string, filename: string, data: string): void {
  try { commit(records, filename, data); }
  catch (cause) {
    const collision = (cause as NodeJS.ErrnoException).code === 'EEXIST';
    throw new RecordError(collision ? 'Verification record already exists; existing records are never overwritten.'
      : 'Cannot safely create the private verification record.', { cause });
  }
}

export function replacePrivate(path: string, data: string, expectedRaw: string): void {
  try { commit(dirname(path), basename(path), data, expectedRaw); }
  catch (cause) { throw new RecordError('Cannot safely replace the private record.', { cause }); }
}

export async function withTask<T>(intake: { records: string; task: string; sha256: string }, action: () => T): Promise<T> {
  try {
    return await withTaskLock(intake.records, intake.task, () => {
      const raw = readPrivate(join(intake.records, intake.task + '.intake.json'), 'Intake receipt');
      if (sha256(raw) !== intake.sha256) throw new InvalidInput('Intake receipt changed while locking.');
      return action();
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code?.startsWith('ERR_WORKRELAY_LOCK_')) {
      throw new RecordError('Cannot lock this task; another verification, handoff or merge may be in progress.');
    }
    throw error;
  }
}
