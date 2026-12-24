import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import type { Fields } from '../storage/files.js';

export const FEATURES = ['causes', 'minimal', 'diagnostics'] as const;
export const MINIMAL = 'Confirm the direct cause and make the smallest complete repair within the approved scope. ' +
  'Preserve passing behavior and verification. Add or revise regression tests when needed. ' +
  'Reuse existing coverage if it already detects the defect.';
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const SHAREABLE = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)*$/;
const PRIVATE = /(?:^|[/._-])(?:secrets?|credentials?|tokens?|passwords?|private[-_]?(?:key|data)|env|id_(?:rsa|ed25519|ecdsa))(?=[/._-]|$)|\.(?:pem|key|p12|pfx)$/i;
const OUTPUT_LIMIT = 256 * 1024;
const MAX_ITEMS = 8;
const GIT_ENV = {
  PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter),
  LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
};

type Change = {
  path: string;
  indexStatus?: string;
  worktree?: 'typeChanged' | 'metadataChanged' | 'missing';
};
export type RepairProof = { path: string; head: string; candidateSha256: string; controlSha256: string };

export function record(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function criteriaId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

export function shareablePath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 160 && SHAREABLE.test(value) && !PRIVATE.test(value);
}

export function failedCriteria(data: Fields): Map<string, unknown> {
  const ids = new Set<string>();
  if (Array.isArray(data.criteria)) {
    for (const item of data.criteria) if (record(item) && criteriaId(item.id)) ids.add(item.id);
  }
  const failures = new Map<string, unknown>();
  if (Array.isArray(data.failures)) {
    for (const item of data.failures) {
      if (record(item) && typeof item.id === 'string' && ids.has(item.id) && item.status === 'fail') {
        failures.set(item.id, item.evidence);
      }
    }
  }
  return failures;
}

export function diagnosticSummary(data: Fields, failedIds: string[]): Fields {
  const diagnostics: Fields = { failedCriteria: failedIds.slice(0, MAX_ITEMS) };
  if (record(data.notes)) {
    if (criteriaId(data.notes.lastRun)) diagnostics.lastRun = data.notes.lastRun;
    if (Array.isArray(data.notes.failures) && data.notes.failures.length) {
      diagnostics.priorFailedApproaches = data.notes.failures.length;
    }
  }
  return diagnostics;
}

// Only use bounded, local Git plumbing. Avoid worktree diff/status, which can
// run configured filters. Disable fsmonitor, object replacement and fetching.
function gitRead(root: string, ...args: string[]): Buffer | null {
  if (!GIT_ENV.PATH) return null;
  const child = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, env: GIT_ENV, timeout: 1000, killSignal: 'SIGKILL',
    maxBuffer: OUTPUT_LIMIT, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const output: Buffer | undefined = child.stdout;
  return !child.error && child.status === 0 && output && output.length <= OUTPUT_LIMIT ? output : null;
}

type IndexItem = { path: string; ctime: bigint; mtime: bigint; size: bigint; flags: string };
function indexEntries(output: Buffer): IndexItem[] | null {
  const raw = output.toString('latin1');
  const entry = /([^\0]+)\0  ctime: (\d+):(\d+)\n  mtime: (\d+):(\d+)\n  dev: \d+\tino: \d+\n  uid: \d+\tgid: \d+\n  size: (\d+)\tflags: ([0-9a-f]+)\n/gy;
  const at = (seconds: string, nanos: string) => BigInt(seconds) * 1_000_000_000n + BigInt(nanos);
  const items: IndexItem[] = [];
  while (entry.lastIndex < raw.length) {
    const matched = entry.exec(raw);
    if (!matched) return null;
    items.push({ path: matched[1]!, ctime: at(matched[2]!, matched[3]!), mtime: at(matched[4]!, matched[5]!),
      size: BigInt(matched[6]!), flags: matched[7]! });
  }
  return items;
}

function worktreeObservation(root: string, entry: IndexItem): Change['worktree'] {
  const fullPath = join(root, entry.path);
  const parent = dirname(fullPath);
  try {
    if (realpathSync(parent) !== parent) return;
    const stat = lstatSync(fullPath, { bigint: true });
    if (!stat.isFile() && !stat.isSymbolicLink()) return 'typeChanged';
    if (stat.size !== entry.size || stat.mtimeNs !== entry.mtime) return 'metadataChanged';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
  }
}

function changesSinceHead(workspace: string): Change[] {
  try {
    const root = realpathSync(workspace);
    if (!gitRead(root, 'rev-parse', '--show-toplevel')?.equals(Buffer.from(root + '\n'))) return [];
    const index = gitRead(root, 'ls-files', '--debug', '-z');
    const staged = gitRead(root, 'diff-index', '--cached', '--name-status', '-z', '--no-renames',
      '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', 'HEAD', '--');
    if (!index || !staged) return [];
    const entries = indexEntries(index);
    if (!entries) return [];
    const changes = new Map<string, Change>();
    const parts = staged.toString('latin1').split('\0');
    for (let index = 0; index < parts.length; index += 2) {
      const status = parts[index]!;
      const path = parts[index + 1];
      if (['A', 'D', 'M', 'T', 'U'].includes(status) && shareablePath(path)) {
        changes.set(path, { path, indexStatus: status });
      }
    }
    for (const entry of entries) {
      if (entry.flags !== '0' || !shareablePath(entry.path)) continue;
      const observation = worktreeObservation(root, entry);
      if (!observation) continue;
      const change = changes.get(entry.path) ?? { path: entry.path };
      change.worktree = observation;
      changes.set(entry.path, change);
    }
    return [...changes.values()];
  } catch {
    return [];
  }
}

function mentionsPath(evidence: unknown, path: string): boolean {
  if (typeof evidence !== 'string' || /[\uD800-\uDFFF]/u.test(evidence)) return false;
  const literal = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-zA-Z0-9_./-])' + literal + '(?![a-zA-Z0-9_/-]|\\.[a-zA-Z0-9_.-])').test(evidence);
}

function possibleCauses(failures: Map<string, unknown>, changes: Change[]): unknown[] {
  if (failures.size < 2 || changes.length !== 1) return [];
  const path = changes[0]!.path;
  const ids = [...failures].filter(([, evidence]) => mentionsPath(evidence, path)).map(([id]) => id);
  if (!ids.length) return [];
  return [{
    inspectFirst: path, mentionedBy: ids.slice(0, MAX_ITEMS),
    reason: 'Git metadata points to this path and it appears in failure evidence. Confirm whether it explains the failures.',
  }];
}

export function buildGuidance(data: Fields, workspace: string, features: readonly string[] = FEATURES): Fields {
  const failures = failedCriteria(data);
  if (!failures.size) return {};
  const guidance: Fields = {};
  if (features.includes('minimal')) guidance.minimal = MINIMAL;
  if (!features.includes('causes') && !features.includes('diagnostics')) return guidance;
  const changes = changesSinceHead(workspace);
  if (features.includes('causes')) {
    const causes = possibleCauses(failures, changes);
    if (causes.length) guidance.causes = causes;
  }
  if (features.includes('diagnostics')) {
    const diagnostics = diagnosticSummary(data, [...failures.keys()]);
    if (changes.length) diagnostics.trackedPaths = changes.slice(0, MAX_ITEMS);
    guidance.diagnostics = diagnostics;
  }
  return guidance;
}

function soleTouchedFile(root: string, target: string): boolean {
  const index = gitRead(root, 'ls-files', '--debug', '-z');
  const entries = index && indexEntries(index);
  if (!entries) return false;
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let found = false;
  for (const entry of entries) {
    // Unexpected flags can hide worktree changes or indicate merge stages.
    if (entry.flags !== '0') return false;
    if (entry.path === target) {
      if (found) return false;
      found = true;
      continue;
    }
    const file = join(root, decode.decode(Buffer.from(entry.path, 'latin1')));
    if (realpathSync(file) !== file) return false;
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.ctimeNs !== entry.ctime || stat.mtimeNs !== entry.mtime || stat.size !== entry.size) {
      return false;
    }
  }
  return found;
}

function approvedFileDigest(file: string, executable: boolean): string | null {
  if (realpathSync(file) !== file) return null;
  const original = lstatSync(file, { bigint: true });
  if (!original.isFile() || original.nlink !== 1n || original.size > BigInt(OUTPUT_LIMIT)) return null;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const same = (stat: typeof original) =>
      stat.isFile() && stat.nlink === 1n && stat.dev === original.dev && stat.ino === original.ino &&
      stat.ctimeNs === original.ctimeNs && stat.size === original.size;
    const stat = fstatSync(fd, { bigint: true });
    if (!same(stat) || ((stat.mode & 0o100n) !== 0n) !== executable) return null;
    const bytes = Buffer.allocUnsafe(OUTPUT_LIMIT + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = readSync(fd, bytes, size, bytes.length - size, null);
      if (read === 0) break;
      size += read;
    }
    if (BigInt(size) !== original.size || !same(lstatSync(file, { bigint: true }))) return null;
    return createHash('sha256').update(bytes.subarray(0, size)).digest('hex');
  } finally {
    closeSync(fd);
  }
}

// The independent validator's one-file control is actionable only while the
// same candidate, reference, HEAD and worktree state can still be identified.
export function provenRepair(proof: RepairProof | undefined, data: Fields, workspace: string): Fields | null {
  if (!proof || !shareablePath(proof.path) ||
      ![...failedCriteria(data).values()].some(evidence => mentionsPath(evidence, proof.path))) return null;
  try {
    const root = realpathSync(workspace);
    const { path, head, candidateSha256, controlSha256 } = proof;
    const currentHead = () => gitRead(root, 'rev-parse', '--show-toplevel', '--verify', 'HEAD')?.equals(
      Buffer.from(root + '\n' + head + '\n'));
    if (!currentHead() || gitRead(root, 'ls-files', '--others', '--exclude-standard', '-z')?.length !== 0) return null;
    const staged = gitRead(root, 'diff-index', '--cached', '--name-only', '--no-renames',
      '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '-z', head, '--');
    if (staged?.length !== 0 || !soleTouchedFile(root, path)) return null;
    const tree = gitRead(root, 'ls-tree', '-z', head, '--', path)?.toString('latin1');
    const blob = tree && /^100(644|755) blob [0-9a-f]+\t([^\0]+)\0$/.exec(tree);
    if (!blob || blob[2] !== path) return null;
    const reference = head + ':' + path;
    const original = gitRead(root, 'cat-file', 'blob', reference);
    if (!original || createHash('sha256').update(original).digest('hex') !== controlSha256) return null;
    if (approvedFileDigest(join(root, path), blob[1] === '755') !== candidateSha256 || !currentHead()) return null;
    return {
      path, reference,
      advice: 'If the file still matches the verified failure, restore only its approved content from the reference. ' +
        'Keep unrelated work. If the checkout has changed, inspect it before editing.',
    };
  } catch {
    return null;
  }
}
