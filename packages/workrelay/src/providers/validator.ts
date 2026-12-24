import { createHash } from 'node:crypto';
import {
  type BigIntStats, closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, readSync,
  realpathSync,
} from 'node:fs';
import { isAbsolute } from 'node:path';
import type { Criterion } from '../core/intake.js';
import { INPUT_LIMIT, InvalidInput, json, line, object } from '../storage/files.js';
import { isolationAvailable, installedRuby, runIsolated } from './isolation.js';
import { type ManagedProcess } from './process.js';
import { VerificationSnapshot, hiddenEntries, splitBytes } from './snapshot.js';

const REVISION = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const VALIDATOR_ERROR = 'Expected an approved executable outside the workspace with mode 0700.';
const CLIENTS = { codex: 'codex-cli 0.179.0', claude: '2.1.357 (Claude Code)' } as const;
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type Provider = keyof typeof CLIENTS;
type Data = { run: string; criteria: Criterion[]; planSha256: string; provisional?: boolean };
type Observation = { checks: unknown; regression?: unknown };
type ValidatorIdentity = { dev: bigint; ino: bigint; sha256: string; header: Buffer };

export class InvalidWorkspace extends Error {}

function sameFile(before: BigIntStats, after: BigIntStats): boolean {
  return before.dev === after.dev && before.ino === after.ino && before.ctimeNs === after.ctimeNs &&
    before.mtimeNs === after.mtimeNs && before.nlink === after.nlink && before.mode === after.mode &&
    before.size === after.size;
}

function stableDigest(path: Buffer, expected: BigIntStats, checkDeadline?: () => void) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  const hash = createHash('sha256');
  const header = Buffer.alloc(1024);
  let copied = 0;
  try {
    if (!sameFile(expected, fstatSync(fd, { bigint: true }))) throw new InvalidInput('File changed during verification.');
    const chunk = Buffer.allocUnsafe(64 * 1024);
    let bytes = 0;
    for (;;) {
      checkDeadline?.();
      const size = readSync(fd, chunk, 0, chunk.length, null);
      if (!size) break;
      bytes += size;
      if (bytes > expected.size) throw new InvalidInput('File changed during verification.');
      if (copied < header.length) {
        const count = Math.min(header.length - copied, size);
        chunk.copy(header, copied, 0, count);
        copied += count;
      }
      hash.update(chunk.subarray(0, size));
    }
    if (BigInt(bytes) !== expected.size || !sameFile(expected, fstatSync(fd, { bigint: true })) ||
        !sameFile(expected, lstatSync(path, { bigint: true }))) {
      throw new InvalidInput('File changed during verification.');
    }
    return { sha256: hash.digest('hex'), header: header.subarray(0, copied) };
  } finally {
    closeSync(fd);
  }
}

function canonical(path: Buffer): boolean {
  return realpathSync.native(path, { encoding: 'buffer' }).equals(path);
}

function workspacePath(workspace: string, relative: Buffer): Buffer {
  if (!relative.length || relative[0] === 0x2f || relative[relative.length - 1] === 0x2f ||
      splitBytes(relative, 0x2f).some(part => !part.length || part.equals(Buffer.from('..')) || part.equals(Buffer.from('.')))) {
    throw new InvalidInput('Invalid Git checkout path.');
  }
  return Buffer.concat([Buffer.from(workspace + '/'), relative]);
}

export class Validator {
  private readonly identity: ValidatorIdentity;
  private live = false;

  constructor(
    private readonly workspace: string,
    private readonly validator: string,
    private readonly runner: ManagedProcess,
  ) {
    this.identity = this.validatorIdentity();
  }

  private validatorIdentity(): ValidatorIdentity {
    try {
      const path = Buffer.from(this.validator);
      const stat = lstatSync(path, { bigint: true });
      if (!isAbsolute(this.validator) || !canonical(path) || this.validator.startsWith(this.workspace + '/') ||
          !stat.isFile() || BigInt(process.geteuid!()) !== stat.uid || stat.nlink !== 1n || (stat.mode & 0o777n) !== 0o700n) {
        throw new InvalidInput(VALIDATOR_ERROR);
      }
      const { sha256, header } = stableDigest(path, stat);
      if (!canonical(path)) throw new InvalidInput(VALIDATOR_ERROR);
      return { dev: stat.dev, ino: stat.ino, sha256, header };
    } catch (error) {
      if (error instanceof InvalidInput) throw error;
      throw new InvalidInput(VALIDATOR_ERROR);
    }
  }

  checkIdentity(): void {
    const current = this.validatorIdentity();
    if (current.dev !== this.identity.dev || current.ino !== this.identity.ino || current.sha256 !== this.identity.sha256) {
      throw new InvalidInput('The approved validator changed.');
    }
  }

  private isolatedMarker(): boolean {
    const [interpreter, marker] = this.identity.header.toString('utf8').split(/\r?\n/, 2);
    if (marker !== '# workrelay: isolated-v1') return false;
    if (interpreter === '#!/bin/sh' || interpreter === '#!/usr/bin/env ruby') return true;
    const ruby = installedRuby();
    return !!ruby && (interpreter === '#!' + ruby || interpreter === '#!' + realpathSync.native(ruby));
  }

  async liveEnabled(provider: Provider, mode: 'on' | 'auto' | 'off'): Promise<boolean> {
    if (mode === 'off') return false;
    this.checkIdentity();
    let live = false;
    try {
      if ((mode === 'on' || this.isolatedMarker()) && await isolationAvailable(this.validator) &&
          await new VerificationSnapshot(this.workspace, this.runner).supported()) {
        if (mode === 'on') live = true;
        else {
          const version = await this.runner.call([provider, '--version'], '', { cwd: this.workspace });
          live = version.code === 0 && version.signal === null && version.stdout.trim() === CLIENTS[provider];
        }
      }
    } catch {
      live = false;
    }
    if (mode === 'on' && !live) throw new InvalidInput('OS-level validator isolation is unavailable.');
    this.live = live;
    return live;
  }

  private async git(...args: string[]): Promise<Buffer> {
    const result = await this.runner.call(['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], '', {
      cwd: this.workspace,
    });
    if (result.code !== 0 || result.signal !== null) throw new InvalidInput('Cannot inspect the verification workspace.');
    return result.rawStdout;
  }

  async checkoutHead(): Promise<string> {
    try {
      const root = await this.git('rev-parse', '--show-toplevel');
      if (!root.equals(Buffer.from(this.workspace + '\n'))) throw new InvalidWorkspace('The checkout does not match the assigned workspace.');
      const revision = (await this.git('rev-parse', '--verify', 'HEAD')).toString('ascii').trim();
      if (!REVISION.test(revision)) throw new InvalidWorkspace('The checkout does not identify a local commit.');
      return revision;
    } catch (error) {
      if (error instanceof InvalidInput) throw new InvalidWorkspace('Cannot inspect the verification checkout.');
      throw error;
    }
  }

  async revision(): Promise<string> {
    const head = await this.checkoutHead();
    if (this.live && hiddenEntries(await this.git('ls-files', '-v', '-z'))) {
      throw new InvalidInput('The Git index hides tracked files from verification.');
    }
    if ((await this.git('status', '--porcelain', '--untracked-files=all')).length === 0) return head;

    const hash = createHash('sha256').update(head);
    hash.update(createHash('sha256').update(await this.git('ls-files', '--stage', '-z')).digest());
    const listed = await this.git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
    for (const name of splitBytes(listed, 0).sort(Buffer.compare)) {
      this.runner.checkDeadline();
      const file = workspacePath(this.workspace, name);
      hash.update(name).update('\0');
      const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
      if (!stat) {
        hash.update('deleted');
        continue;
      }
      if (!canonical(file.subarray(0, file.lastIndexOf(0x2f)))) {
        throw new InvalidInput('A verification file is outside the assigned workspace.');
      }
      hash.update(String(stat.mode)).update('\0');
      if (stat.isSymbolicLink()) hash.update(createHash('sha256').update(readlinkSync(file, { encoding: 'buffer' })).digest('hex'));
      else if (stat.isFile()) hash.update(stableDigest(file, stat, () => this.runner.checkDeadline()).sha256);
      else throw new InvalidInput('A verification path is not a regular file.');
    }
    return hash.digest('hex');
  }

  private async observations(data: Data, revision: string, snapshot?: string): Promise<Observation> {
    this.checkIdentity();
    const payload = line({ run: data.run, criteria: data.criteria, planSha256: data.planSha256, revision });
    const result = snapshot
      ? await runIsolated(this.runner, [this.validator], payload, snapshot)
      : await this.runner.call([this.validator], payload, { cwd: this.workspace });
    if (result.code !== 0 || result.signal !== null || result.rawStdout.length > INPUT_LIMIT) {
      throw new InvalidInput('The independent validator failed or returned oversized observations.');
    }
    let output: string;
    try {
      output = UTF8.decode(result.rawStdout);
    } catch {
      throw new InvalidInput('Validator observations must be UTF-8.');
    }
    const value = json(output, 'Validator observations');
    if (Array.isArray(value)) return { checks: value };
    const report = object(value, ['checks', 'regression'], 'Validator report');
    if (!report.regression || typeof report.regression !== 'object' || Array.isArray(report.regression)) {
      throw new InvalidInput('The validator regression evidence must be an object.');
    }
    return { checks: report.checks, regression: report.regression };
  }

  async verify(data: Data): Promise<Observation & { revision: string; head: string }> {
    const head = await this.checkoutHead();
    const revision = await this.revision();
    const report = data.provisional
      ? await new VerificationSnapshot(this.workspace, this.runner).with(async snapshot => {
          if (await this.revision() !== revision || await this.checkoutHead() !== head) {
            throw new InvalidInput('The checkout changed during live verification.');
          }
          return this.observations(data, revision, snapshot);
        })
      : await this.observations(data, revision);
    if (await this.checkoutHead() !== head) throw new InvalidInput('The checkout changed during verification.');
    this.checkIdentity();
    return { ...report, revision, head };
  }
}
