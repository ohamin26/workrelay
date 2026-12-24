import { lstatSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  boundedUtf8,
  descriptiveText,
  INPUT_LIMIT,
  InvalidInput,
  json,
  object,
  ownedDirectory,
  pretty,
  readPrivate,
  readRegular,
  RecordError,
  savePrivate,
  sha256,
  SKILL_VERSION,
  slug,
  version,
} from '../storage/files.js';

const PROFILE_LIMIT = 64 * 1024;
export const REQUEST_LIMIT = INPUT_LIMIT;

export type Destination = { target: string; base: string };
type SourceType = 'chat' | 'file';
type Workspace = { mode: string; path: string };
type VerificationCheck = { method: string; outcome: string };
type ImplementationMethod = 'native' | 'pstack';
export type Criterion = VerificationCheck & {
  id: string;
  kind: 'behavior' | 'scope';
  required: boolean;
  runnerCommand?: string;
};
export type Intake = {
  task: string;
  records: string;
  sha256: string;
  profileCriteria: Criterion[];
  skillVersion: string;
  destination: Destination | null;
  workspace: Workspace;
  source: { type: string; sha256: string };
  implementationMethod: ImplementationMethod;
};

const usage = [
  'Usage: node workrelay.cjs intake --profile PROFILE.json --task TASK (--chat | --file PATH)',
  '                                 [--target OWNER/REPO --base BRANCH] [--record]',
  '',
  'Read a UTF-8 request (stdin with --chat), validate the profile and print a',
  'local intake snapshot. No remote access or publication is performed.',
  '--record also saves the snapshot without replacing an existing task record.',
  '',
].join('\n');

function options(args: string[]) {
  const data = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    let value: string | true = true;
    switch (flag) {
      case '--profile':
      case '--task':
      case '--file':
      case '--target':
      case '--base': {
        const next = args[++i];
        if (!next || next.startsWith('--')) throw new InvalidInput('An option is missing its value.');
        value = next;
        break;
      }
      case '--chat':
      case '--record':
        break;
      default:
        throw new InvalidInput('Unrecognized argument. Use --help for usage.');
    }
    if (data.has(flag)) throw new InvalidInput('Options cannot be repeated.');
    data.set(flag, value);
  }

  const profile = data.get('--profile') as string | undefined;
  const task = data.get('--task') as string | undefined;
  const file = data.get('--file') as string | undefined;
  const target = data.get('--target') as string | undefined;
  const base = data.get('--base') as string | undefined;
  if (!profile || !task) throw new InvalidInput('--profile and --task are required.');
  if (data.has('--chat') === Boolean(file)) throw new InvalidInput('Select exactly one of --chat or --file.');
  if (Boolean(target) !== Boolean(base)) throw new InvalidInput('Specify --target and --base together.');
  return { profile, task, file, target, base, record: data.has('--record') };
}

function expandPath(value: string, root = process.cwd()): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return resolve(homedir(), '.' + value.slice(1));
  if (value.startsWith('~')) {
    const slash = value.indexOf('/');
    const account = slash === -1 ? value.slice(1) : value.slice(1, slash);
    const current = userInfo();
    if (account !== current.username) throw new InvalidInput('Cannot resolve the named home directory.');
    return resolve(current.homedir, slash === -1 ? '' : '.' + value.slice(slash));
  }
  return resolve(root, value);
}

function directory(value: unknown, root: string, label: string): string {
  const path = expandPath(descriptiveText(value, label), root);
  try {
    if (!lstatSync(path).isDirectory()) {
      throw new InvalidInput(label + ' must be an existing directory, not a symlink.');
    }
    return realpathSync(path);
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput(label + ' must be an existing directory.');
  }
}

export function validateDestination(target: unknown, base: unknown, label: string): Destination {
  if (typeof target !== 'string' || !/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\/[A-Za-z0-9_.-]+$/.test(target)) {
    throw new InvalidInput(label + ' requires an OWNER/REPO target, not a URL.');
  }
  const [owner, repo] = target.split('/') as [string, string];
  if (owner.length > 39 || repo.length > 100 || repo === '.' || repo === '..' || repo.toLowerCase().endsWith('.git')) {
    throw new InvalidInput(label + ' contains an invalid repository name.');
  }
  if (typeof base !== 'string' || base.length > 255 || !/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(base) ||
      base === 'HEAD' || base.startsWith('refs/') || base.includes('..') || base.endsWith('.') || base.endsWith('/') ||
      base.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock'))) {
    throw new InvalidInput(label + ' requires a plain target branch name.');
  }
  return { target, base };
}

export function implementationMethod(value: unknown, label: string): ImplementationMethod {
  if (value === 'native' || value === 'pstack') return value;
  throw new InvalidInput(label + ' must be native or pstack.');
}

function workspaceMode(value: unknown): value is string {
  return value === 'current' || value === 'directory' || value === 'worktree';
}

function loadProfile(file: string) {
  const path = expandPath(file);
  const home = realpathSync(dirname(path));
  const raw = readRegular(join(home, basename(path)), PROFILE_LIMIT, 'Profile');
  let decoded: unknown;
  try {
    decoded = json(raw, 'Profile');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new InvalidInput('Profile must contain a valid JSON object.');
  }
  const profile = object(decoded, ['schemaVersion', 'id', 'version', 'sources', 'workspace', 'recordsDir',
    'roles', 'verification'], 'Profile', ['defaults', 'implementationMethod']);
  if (profile.schemaVersion !== 1) throw new InvalidInput('Profile schemaVersion must be 1.');
  const id = slug(profile.id, 'Profile id');
  const profileVersion = version(profile.version, 'Profile version');

  const sources = profile.sources;
  if (!Array.isArray(sources) || !sources.length || new Set(sources).size !== sources.length ||
      sources.some(source => source !== 'chat' && source !== 'file')) {
    throw new InvalidInput('Profile sources must contain chat, file, or both (without duplicates).');
  }

  const workspace = object(profile.workspace, ['mode', 'path'], 'Profile workspace');
  if (!workspaceMode(workspace.mode)) {
    throw new InvalidInput('Profile workspace mode must be current, directory, or worktree.');
  }
  const area = { ...workspace, path: directory(workspace.path, home, 'Workspace path') } as Workspace;
  const records = directory(profile.recordsDir, home, 'Records directory');

  const roles = object(profile.roles, ['implementer', 'verifier'], 'Profile roles');
  for (const value of Object.values(roles)) descriptiveText(value, 'Each role');

  const verification = profile.verification;
  if (!Array.isArray(verification) || !verification.length) {
    throw new InvalidInput('Profile verification must contain at least one method and its observable outcome.');
  }
  for (const item of verification) {
    const check = object(item, ['method', 'outcome'], 'Verification check');
    for (const value of Object.values(check)) descriptiveText(value, 'Verification method or outcome');
  }

  const method = Object.hasOwn(profile, 'implementationMethod')
    ? implementationMethod(profile.implementationMethod, 'Profile implementation method')
    : undefined;
  let defaults: Destination | null = null;
  if (Object.hasOwn(profile, 'defaults')) {
    const suggested = object(profile.defaults, ['target', 'base'], 'Profile destination defaults');
    defaults = validateDestination(suggested.target, suggested.base, 'Profile destination defaults');
  }
  return { id, version: profileVersion, sources, workspace: area, records, roles, verification, method, defaults };
}

export function saveSnapshot(snapshot: string, records: string, task: string): void {
  const filename = slug(task, 'Task ID') + '.intake.json';
  try {
    ownedDirectory(records);
  } catch (error) {
    if (error instanceof InvalidInput || error instanceof RecordError) {
      throw new RecordError('Records directory must be owned by the current user and not writable by others.');
    }
    throw new RecordError('Cannot safely save an intake record in the chosen directory.');
  }
  try {
    savePrivate(records, filename, snapshot);
  } catch (error) {
    if (error instanceof RecordError && (error.cause as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') {
      throw new RecordError('This task already has an intake record. Inspect it and preview changes without --record.');
    }
    throw new RecordError('Cannot safely save an intake record in the chosen directory.');
  }
}

export function intake(args: string[]): string {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return usage;
  const selected = options(args);
  const profile = loadProfile(selected.profile);
  const task = slug(selected.task, 'Task ID');
  const destination = selected.target
    ? validateDestination(selected.target, selected.base, 'Explicit destination')
    : null;
  const type: SourceType = selected.file === undefined ? 'chat' : 'file';
  if (!profile.sources.includes(type)) throw new InvalidInput('Selected request source is not enabled in this profile.');
  const original = selected.file === undefined
    ? boundedUtf8(0, REQUEST_LIMIT, 'Chat request')
    : readRegular(selected.file, REQUEST_LIMIT, 'File request');
  const snapshot = pretty({
    receiptSchemaVersion: 1,
    skillVersion: version(SKILL_VERSION, 'Skill version'),
    profile: { id: profile.id, version: profile.version },
    task,
    source: { type, sha256: sha256(original) },
    workspace: profile.workspace,
    recordsDir: profile.records,
    roles: profile.roles,
    verification: profile.verification,
    destination,
    suggestedDestination: profile.defaults,
    publicationAuthority: 'not_granted',
    ...(profile.method === undefined ? {} : { implementationMethod: profile.method }),
  });
  if (selected.record) saveSnapshot(snapshot, profile.records, task);
  return snapshot;
}

export function profileCriteria(value: unknown): Criterion[] {
  if (!Array.isArray(value) || !value.length) throw new InvalidInput('Intake receipt has no verification criteria.');
  return value.map((item, index) => {
    const check = object(item, ['method', 'outcome'], 'Profile verification criterion');
    for (const field of Object.values(check)) descriptiveText(field, 'Profile verification criterion');
    return { id: 'profile-' + (index + 1), kind: 'behavior', required: true, ...(check as VerificationCheck) };
  });
}

export function intakeSnapshot(input: string): Intake {
  const path = expandPath(input);
  try {
    const records = realpathSync(dirname(path));
    ownedDirectory(records);
    const raw = readPrivate(join(records, basename(path)), 'Intake receipt');
    return parseReceipt(raw, records, basename(path));
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('Cannot locate a private intake receipt.');
  }
}

export function parseReceipt(raw: string, records: string, filename: string): Intake {
  const snap = object(json(raw, 'Intake receipt'), ['skillVersion', 'profile', 'task', 'source', 'workspace',
    'recordsDir', 'roles', 'verification', 'destination', 'suggestedDestination', 'publicationAuthority'],
  'Intake receipt', ['receiptSchemaVersion', 'implementationMethod']);
  const skillVersion = version(snap.skillVersion, 'Intake skill version');
  if (Object.hasOwn(snap, 'receiptSchemaVersion')) {
    if (snap.receiptSchemaVersion !== 1) throw new InvalidInput('Unsupported intake receipt schema.');
  } else if (skillVersion !== '0.1.0') {
    throw new InvalidInput('Intake receipt is missing its schema version.');
  }
  const task = slug(snap.task, 'Intake task');
  if (snap.recordsDir !== records || filename !== task + '.intake.json' ||
      snap.publicationAuthority !== 'not_granted') {
    throw new InvalidInput('Intake receipt does not match this task or records directory.');
  }

  const profile = object(snap.profile, ['id', 'version'], 'Intake profile');
  slug(profile.id, 'Intake profile id');
  version(profile.version, 'Intake profile version');
  const source = object(snap.source, ['type', 'sha256'], 'Intake source');
  if ((source.type !== 'chat' && source.type !== 'file') || typeof source.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(source.sha256)) {
    throw new InvalidInput('Intake source is invalid.');
  }
  const workspace = object(snap.workspace, ['mode', 'path'], 'Intake workspace');
  if (!workspaceMode(workspace.mode) || !descriptiveText(workspace.path, 'Intake workspace path').startsWith('/')) {
    throw new InvalidInput('Intake workspace is invalid.');
  }
  const roles = object(snap.roles, ['implementer', 'verifier'], 'Intake roles');
  for (const value of Object.values(roles)) descriptiveText(value, 'Intake role');
  for (const value of [snap.destination, snap.suggestedDestination]) {
    if (value === null) continue;
    const choice = object(value, ['target', 'base'], 'Intake destination');
    validateDestination(choice.target, choice.base, 'Intake destination');
  }
  const method = implementationMethod(
    Object.hasOwn(snap, 'implementationMethod') ? snap.implementationMethod : 'native',
    'Intake implementation method',
  );
  return {
    task,
    records,
    sha256: sha256(raw),
    profileCriteria: profileCriteria(snap.verification),
    skillVersion,
    destination: snap.destination as Destination | null,
    workspace: workspace as Workspace,
    source: source as Intake['source'],
    implementationMethod: method,
  };
}
