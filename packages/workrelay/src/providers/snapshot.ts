import { createHash } from 'node:crypto';
import {
  type BigIntStats, chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readSync, realpathSync, rmSync, writeFileSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ProcessFailed as Failure, type ManagedProcess } from './process.js';

export const MAX_BYTES = 512 * 1024 * 1024;
const MAX_PATHS = 100_000;
const MAX_DEPTH = 64;
const BLOCK = 64 * 1024;
const DOT_GIT = Buffer.from('.git');
const SEP = Buffer.from(sep);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
type Process = Pick<ManagedProcess, 'call' | 'checkDeadline'>;
type GitLayout = { format: 'sha1' | 'sha256'; index: string; gitdir: string };
type GitState = Omit<GitLayout, 'index' | 'gitdir'> & {
  head: string; branch: string | null; refs: Buffer; tracked: Buffer;
  blobs: string[]; index: Buffer; untracked: Buffer;
};
type Stamp = readonly [bigint, bigint, bigint, bigint, bigint, bigint, bigint];
type Manifest = Map<string, [Stamp, string | null]>;
type Visit = (path: Buffer, name: Buffer, stat: BigIntStats) => void;

function reject(): never {
  throw new Failure('Verification snapshot was unsafe or changed.');
}

function stamp(stat: BigIntStats): Stamp {
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs];
}

function beneath(path: string, root: string): boolean {
  return path.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** File names from Git and from the directory walker are byte strings. */
function nativePath(root: Buffer, child: Buffer): Buffer {
  if (child.length === 0) return root;
  if (root.length === 0) return child;
  return Buffer.concat(root[root.length - 1] === SEP[0] ? [root, child] : [root, SEP, child]);
}

function canonical(path: Buffer): boolean {
  return realpathSync.native(path, { encoding: 'buffer' }).equals(path);
}

export function splitBytes(raw: Buffer, delimiter: number): Buffer[] {
  const fields: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const end = raw.indexOf(delimiter, offset);
    if (end < 0) {
      fields.push(raw.subarray(offset));
      break;
    }
    fields.push(raw.subarray(offset, end));
    offset = end + 1;
  }
  return fields;
}

export function hiddenEntries(tracked: Buffer): boolean {
  return splitBytes(tracked, 0).some(entry => entry[1] === 0x20 &&
    (entry[0] === 0x53 || (entry[0]! >= 0x61 && entry[0]! <= 0x7a)));
}

function splitLines(value: Buffer): string[] {
  return splitBytes(value, 0x0a).map(line => utf8.decode(line));
}

function gitEnv(): NodeJS.ProcessEnv {
  return {
    PATH: (process.env.PATH ?? '').split(delimiter).filter(part => part.startsWith('/')).join(delimiter),
    LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
  };
}

function readStable<T>(path: Buffer, before: BigIntStats, read: (fd: number) => T): T {
  const original = stamp(before);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!canonical(path) || !isDeepStrictEqual(stamp(fstatSync(fd, { bigint: true })), original)) reject();
    const result = read(fd);
    if (!isDeepStrictEqual(stamp(fstatSync(fd, { bigint: true })), original) ||
        !canonical(path) || !isDeepStrictEqual(stamp(lstatSync(path, { bigint: true })), original)) reject();
    return result;
  } finally {
    closeSync(fd);
  }
}

function traverse(root: Buffer, gitMetadata: boolean, visit: Visit, parent: Buffer = Buffer.alloc(0), depth = 0): void {
  if (depth > MAX_DEPTH) reject();
  const path = nativePath(root, parent);
  const stat = lstatSync(path, { bigint: true });
  if ((!stat.isDirectory() && !stat.isFile()) || !canonical(path)) reject();
  visit(path, parent, stat);
  if (!stat.isDirectory()) return;
  for (const child of readdirSync(path, { encoding: 'buffer' }).sort(Buffer.compare)) {
    if (parent.length === 0 && !gitMetadata && child.equals(DOT_GIT)) continue;
    if (!gitMetadata && child.toString('latin1').toLowerCase() === '.git') reject();
    traverse(root, gitMetadata, visit, nativePath(parent, child), depth + 1);
  }
  if (!canonical(path) || !isDeepStrictEqual(stamp(lstatSync(path, { bigint: true })), stamp(stat))) reject();
}

function logicalTree(manifest: Manifest): Map<string, [bigint, string | null]> {
  return new Map(Array.from(manifest, ([name, [stat, digest]]) => [name, [stat[2] & (digest ? 0o170111n : 0o170000n), digest]]));
}

function unseal(path: Buffer): void {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isDirectory() || !canonical(path)) return;
  chmodSync(path, 0o700);
  for (const name of readdirSync(path, { encoding: 'buffer' })) unseal(nativePath(path, name));
}

export class VerificationSnapshot {
  private readonly workspace: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(workspace: string, private readonly runner: Process) {
    this.workspace = realpathSync.native(workspace);
    this.env = gitEnv();
  }

  async supported(): Promise<boolean> {
    try {
      const scratch = realpathSync.native(tmpdir());
      if (scratch === this.workspace || beneath(scratch, this.workspace)) return false;
      const layout = await this.layout(this.workspace);
      let entries = 0;
      let bytes = 0n;
      const account = (stat: BigIntStats) => {
        entries++;
        if (stat.isFile()) bytes += stat.size;
        if (entries > MAX_PATHS || bytes > MAX_BYTES) reject();
      };
      this.gitDirectory(this.workspace, layout.gitdir, account);
      account(lstatSync(layout.index, { bigint: true }));
      const state = await this.gitState(this.workspace, layout);
      if (!state.untracked.equals(await this.git(this.workspace, 'ls-files', '--others', '--exclude-per-directory=.gitignore', '-z'))) {
        return false;
      }
      this.walk(this.workspace, false, (_path, _name, stat) => account(stat));
      return true;
    } catch {
      return false;
    }
  }

  async with<T>(verify: (copy: string) => Promise<T> | T): Promise<T> {
    const temporaryRoot = realpathSync.native(tmpdir());
    if (temporaryRoot === this.workspace || beneath(temporaryRoot, this.workspace)) reject();
    const directory = mkdtempSync(join(temporaryRoot, 'workrelay-verification-'));
    const copy = join(directory, 'work');
    try {
      mkdirSync(copy, { mode: 0o700 });
      const layout = await this.layout(this.workspace);
      const gitdir = this.gitDirectory(this.workspace, layout.gitdir);
      const state = await this.gitState(this.workspace, layout);
      const source = this.scan(this.workspace, false, copy);
      await this.importGit(copy, state);
      if (!isDeepStrictEqual(await this.gitState(copy), state) || !await this.unchanged(source, state, gitdir)) reject();
      this.seal(copy);
      const saved = this.scan(copy, true);
      const candidate = new Map(Array.from(saved).filter(([name]) => name !== '.git' && !name.startsWith('.git/')));
      if (!isDeepStrictEqual(logicalTree(candidate), logicalTree(source))) reject();
      const result = await verify(copy);
      if (!isDeepStrictEqual(this.scan(copy, true), saved) || !await this.unchanged(source, state, gitdir)) reject();
      return result;
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError || (error as NodeJS.ErrnoException).code?.startsWith('E')) {
        throw new Failure('Cannot copy or verify a stable workspace snapshot.');
      }
      throw error;
    } finally {
      unseal(Buffer.from(copy));
      rmSync(directory, { recursive: true, force: true });
    }
  }

  private async invoke(directory: string, args: string[], input: Buffer | string = '') {
    this.runner.checkDeadline();
    return this.runner.call(['git', '-C', directory, '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], input, {
      cwd: directory,
      env: this.env,
    });
  }

  private async git(directory: string, ...args: string[]): Promise<Buffer> {
    return this.gitInput(directory, args, '');
  }

  private async gitInput(directory: string, args: string[], input: Buffer | string): Promise<Buffer> {
    const result = await this.invoke(directory, args, input);
    if (result.code !== 0 || result.signal !== null) reject();
    return result.rawStdout;
  }

  private async layout(directory: string): Promise<GitLayout> {
    const output = await this.git(directory, 'rev-parse', '--path-format=absolute',
      '--show-toplevel', '--is-shallow-repository', '--show-object-format', '--git-path', 'index',
      '--absolute-git-dir', '--shared-index-path');
    const prefix = Buffer.from(`${directory}\nfalse\n`);
    if (!output.subarray(0, prefix.length).equals(prefix)) reject();
    const lines = splitLines(output.subarray(prefix.length));
    const [format, index, gitdir] = lines;
    if (lines.length !== 3 || !gitdir || (format !== 'sha1' && format !== 'sha256') || index !== join(gitdir, 'index')) reject();
    return { format, index, gitdir };
  }

  private async gitState(directory: string, layout?: GitLayout): Promise<GitState> {
    const { format, index } = layout ?? await this.layout(directory);
    const oid = format === 'sha1' ? /^[0-9a-f]{40}$/ : /^[0-9a-f]{64}$/;
    const head = (await this.git(directory, 'rev-parse', '--verify', 'HEAD^{commit}')).toString('ascii').trimEnd();
    if (!oid.test(head)) reject();
    const symbolic = await this.invoke(directory, ['symbolic-ref', '-q', 'HEAD']);
    if (symbolic.signal !== null || (symbolic.code !== 0 && symbolic.code !== 1)) reject();
    const branch = symbolic.code === 0 ? utf8.decode(symbolic.rawStdout).replace(/\n$/, '') : null;
    if (branch !== null && !branch.startsWith('refs/heads/')) reject();
    const refs = await this.git(directory, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/tags');
    const tracked = await this.git(directory, 'ls-files', '-v', '--stage', '-z');
    if (hiddenEntries(tracked)) reject();
    const blobs = splitBytes(tracked, 0).map(entry => {
      const tab = entry.indexOf(0x09, 2);
      if (tab < 0) reject();
      const [mode, object, stage] = entry.subarray(2, tab).toString('ascii').split(' ');
      if ((mode !== '100644' && mode !== '100755') || !object || !oid.test(object) || !/^[0-3]$/.test(stage ?? '')) reject();
      return object;
    });
    return {
      format, head, branch, refs, tracked, blobs, index: this.readIndex(index),
      untracked: await this.git(directory, 'ls-files', '--others', '--exclude-standard', '-z'),
    };
  }

  private async importGit(directory: string, state: GitState): Promise<void> {
    await this.git(directory, 'init', '--quiet', '--template=', `--object-format=${state.format}`);
    const refs = splitBytes(state.refs, 0x0a).map(ref => {
      const separator = ref.indexOf(0x20);
      if (separator < 1) reject();
      return [ref.subarray(0, separator).toString('ascii'), ref.subarray(separator + 1)] as const;
    });
    const roots = [...new Set([state.head, ...refs.map(([id]) => id), ...state.blobs])];
    const pack = join(directory, '.git', 'objects', 'pack', 'pack');
    await this.gitInput(this.workspace, ['pack-objects', '--quiet', '--revs', pack], roots.join('\n') + '\n');
    if (refs.length) {
      const updates = refs.map(([id, ref]) => Buffer.concat([Buffer.from('create '), ref, Buffer.from(`\0${id}\0`)]));
      await this.gitInput(directory, ['update-ref', '--stdin', '-z'], Buffer.concat(updates));
    }
    if (state.branch) await this.git(directory, 'symbolic-ref', 'HEAD', state.branch);
    else await this.git(directory, 'update-ref', '--no-deref', 'HEAD', state.head);
    writeFileSync(join(directory, '.git', 'index'), state.index);
  }

  private readIndex(path: string): Buffer {
    const bytes = Buffer.from(path);
    if (!canonical(bytes)) reject();
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > MAX_BYTES) reject();
    return readStable(bytes, stat, fd => {
      const data = Buffer.allocUnsafe(Number(stat.size) + 1);
      let used = 0;
      while (used < data.length) {
        this.runner.checkDeadline();
        const count = readSync(fd, data, used, Math.min(BLOCK, data.length - used), null);
        if (!count) break;
        used += count;
      }
      if (BigInt(used) !== stat.size) reject();
      return data.subarray(0, used);
    });
  }

  private gitDirectory(workspace: string, gitdir: string, account?: (stat: BigIntStats) => void) {
    const marker = join(workspace, '.git');
    const entry = lstatSync(marker, { bigint: true });
    const stat = lstatSync(gitdir, { bigint: true });
    if ((!entry.isDirectory() && (!entry.isFile() || entry.nlink !== 1n)) ||
        !beneath(gitdir, dirname(workspace)) || !stat.isDirectory() || realpathSync.native(gitdir) !== gitdir) reject();
    if (['commondir', 'objects/info/alternates', 'objects/info/http-alternates']
      .some(name => lstatSync(join(gitdir, name), { throwIfNoEntry: false }))) reject();
    let entries = 0;
    for (const name of ['objects', 'refs']) {
      traverse(Buffer.from(join(gitdir, name)), true, (_path, _entry, child) => {
        account?.(child);
        this.runner.checkDeadline();
        if (++entries > MAX_PATHS) reject();
      });
    }
    return [entry.dev, entry.ino, gitdir, stat.dev, stat.ino] as const;
  }

  private async unchanged(source: Manifest, state: GitState, gitdir: ReturnType<VerificationSnapshot['gitDirectory']>): Promise<boolean> {
    const layout = await this.layout(this.workspace);
    return isDeepStrictEqual(this.gitDirectory(this.workspace, layout.gitdir), gitdir) &&
      isDeepStrictEqual(this.scan(this.workspace, false), source) &&
      isDeepStrictEqual(await this.gitState(this.workspace, layout), state);
  }

  private walk(root: string, gitMetadata: boolean, visit: Visit): void {
    let entries = 0;
    let bytes = 0n;
    traverse(Buffer.from(root), gitMetadata, (path, name, stat) => {
      this.runner.checkDeadline();
      if (++entries > MAX_PATHS) reject();
      if (!stat.isDirectory()) {
        if (!stat.isFile() || stat.nlink !== 1n) reject();
        bytes += stat.size;
        if (bytes > MAX_BYTES) reject();
      }
      visit(path, name, stat);
    });
  }

  private scan(root: string, gitMetadata: boolean, copyTo?: string): Manifest {
    const manifest: Manifest = new Map();
    const destination = copyTo ? Buffer.from(copyTo) : null;
    this.walk(root, gitMetadata, (path, name, stat) => {
      const target = destination ? nativePath(destination, name) : null;
      if (stat.isDirectory()) {
        if (target && name.length) mkdirSync(target, { mode: 0o700 });
        manifest.set(name.toString('latin1'), [stamp(stat), null]);
      } else {
        manifest.set(name.toString('latin1'), [stamp(stat), this.digestFile(path, stat, target)]);
      }
    });
    return manifest;
  }

  private digestFile(path: Buffer, stat: BigIntStats, target: Buffer | null): string {
    const hash = createHash('sha256');
    readStable(path, stat, fd => {
      const output = target !== null ? openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600) : null;
      try {
        const chunk = Buffer.allocUnsafe(BLOCK);
        let size = 0;
        for (;;) {
          this.runner.checkDeadline();
          const count = readSync(fd, chunk, 0, chunk.length, null);
          if (!count) break;
          size += count;
          if (size > stat.size) reject();
          hash.update(chunk.subarray(0, count));
          if (output !== null) {
            let written = 0;
            while (written < count) {
              const length = writeSync(output, chunk, written, count - written);
              if (length === 0) reject();
              written += length;
            }
          }
        }
        if (BigInt(size) !== stat.size) reject();
      } finally {
        if (output !== null) closeSync(output);
      }
    });
    if (target) chmodSync(target, 0o400 | Number(stat.mode & 0o111n));
    return hash.digest('hex');
  }

  private seal(root: string): void {
    const directories: Buffer[] = [];
    traverse(Buffer.from(root), true, (path, _, stat) => {
      if (stat.isDirectory()) directories.push(path);
      else {
        if (stat.nlink !== 1n) reject();
        chmodSync(path, 0o400 | Number(stat.mode & 0o111n));
      }
    });
    directories.reverse().forEach(path => chmodSync(path, 0o500));
  }
}
