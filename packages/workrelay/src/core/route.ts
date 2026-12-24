import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  descriptiveText, InvalidInput, json, object, present, pretty, readPrivate, readRegular,
  RecordError, savePrivate, sha256, version, withTask,
} from '../storage/files.js';
import { intakeSnapshot, type Intake } from './intake.js';
import { resolveSession, type RegisteredSession } from './session.js';
import { parsePlainYaml, YamlError } from './yaml.js';

const OPTIONS = ['--intake', '--method', '--pstack-root', '--skill', '--session'];
const SKILLS = ['tdd', 'principle-prove-it-works'];
const BINDING_KEYS = ['schemaVersion', 'status', 'task', 'intakeSha256', 'source', 'method',
  'workspace', 'owner', 'session', 'playbook', 'integrationAuthority'];
const USAGE = `Usage: node workrelay.cjs route --intake RECEIPT.json [--method native|pstack]
                     [--pstack-root DIRECTORY --skill tdd|principle-prove-it-works]
                     [--session REGISTERED_SESSION.json]

Bind a local task to one implementation owner; nothing is launched.
When selecting pstack, supply a trusted installed Codex plugin directory.
Output and the saved execution binding are private.
`;

type Playbook = { name: string; path: string; version: string; sha256: string };
export type Binding = {
  schemaVersion: 1; status: 'ready'; task: string; intakeSha256: string; source: Intake['source'];
  method: 'native' | 'pstack'; workspace: string; owner: 'registered-session' | 'current-agent';
  session: RegisteredSession | null; playbook: Playbook | null; integrationAuthority: 'none';
};

function argumentsFor(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index]!, value = args[index + 1];
    if (!OPTIONS.includes(flag) || Object.hasOwn(options, flag) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid or repeated routing option. Use --help for usage.');
    }
    options[flag] = value;
  }
  if (!options['--intake']) throw new InvalidInput('A private intake receipt is required.');
  return options;
}

function pluginFile(root: string, parts: string[], label: string): [string, string] {
  let path = root;
  for (const part of parts.slice(0, -1)) {
    path = join(path, part);
    if (!lstatSync(path).isDirectory()) throw new InvalidInput(`${label} directory must not be a symlink.`);
  }
  path = join(path, parts.at(-1)!);
  if (realpathSync(path) !== path) throw new InvalidInput(`${label} must be inside the selected plugin.`);
  return [path, readRegular(path, 64 * 1024, label)];
}

function checkFrontMatter(raw: string, skill: string): void {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?\n([\s\S]*)/m.exec(raw);
  if (!match || match.index !== 0 || !match[2]?.trim()) {
    throw new InvalidInput('The pstack skill must contain metadata and nonempty guidance.');
  }
  try {
    const data = parsePlainYaml(match[1]!);
    if (!data || typeof data !== 'object' || Array.isArray(data) || !('name' in data) || data.name !== skill) {
      throw new InvalidInput('The pstack skill does not match the selected name.');
    }
  } catch (error) {
    if (error instanceof YamlError) throw new InvalidInput('The pstack skill has invalid metadata.');
    throw error;
  }
}

function expanded(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return resolve(homedir(), path.slice(2));
  return resolve(path);
}

function pstackPlaybook(options: Record<string, string>): Playbook {
  const requested = options['--pstack-root'], skill = options['--skill'];
  if (!requested || !skill) {
    throw new InvalidInput('pstack selected: specify a trusted installed plugin root and supported skill. No fallback.');
  }
  if (!SKILLS.includes(skill)) {
    throw new InvalidInput('Choose a supported pstack skill: tdd or principle-prove-it-works.');
  }
  try {
    const requestedRoot = expanded(requested);
    if (!lstatSync(requestedRoot).isDirectory()) {
      throw new InvalidInput('pstack plugin root must be an existing directory, not a symlink.');
    }
    const root = realpathSync(requestedRoot);
    const [, rawManifest] = pluginFile(root, ['.codex-plugin', 'plugin.json'], 'pstack manifest');
    const manifest = json(rawManifest, 'pstack manifest');
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
        !('name' in manifest) || manifest.name !== 'pstack') {
      throw new InvalidInput('The selected directory does not contain the pstack Codex plugin.');
    }
    const release = version('version' in manifest ? manifest.version : undefined, 'pstack plugin version');
    const [path, raw] = pluginFile(root, ['skills', skill, 'SKILL.md'], 'pstack skill');
    checkFrontMatter(raw, skill);
    return { name: skill, path, version: release, sha256: sha256(raw) };
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('The selected pstack installation or skill is unavailable; no fallback was selected.');
  }
}

export function workspacePath(intake: Intake): string {
  const path = intake.workspace.path;
  try {
    if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) {
      throw new InvalidInput('The recorded workspace is no longer a canonical directory.');
    }
    return path;
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('The recorded workspace is unavailable.');
  }
}

export function binding(options: Record<string, string>, intake: Intake, localOnly = false): Binding {
  const method = options['--method'] ?? intake.implementationMethod;
  if (method !== 'native' && method !== 'pstack') {
    throw new InvalidInput('Implementation method must be native or pstack.');
  }
  if (method === 'native' && (Object.hasOwn(options, '--pstack-root') || Object.hasOwn(options, '--skill'))) {
    throw new InvalidInput('pstack plugin and skill options are only valid when pstack is selected.');
  }
  const workspace = workspacePath(intake);
  const playbook = method === 'pstack' ? pstackPlaybook(options) : null;
  const sessionPath = options['--session'];
  const session = sessionPath === undefined ? null : resolveSession(expanded(sessionPath), intake, localOnly);
  return { schemaVersion: 1, status: 'ready', task: intake.task, intakeSha256: intake.sha256,
    source: intake.source, method, workspace, owner: session ? 'registered-session' : 'current-agent',
    session, playbook, integrationAuthority: 'none' };
}

function executionPath(intake: Intake, seal = false): string {
  return join(intake.records, `${intake.task}.execution${seal ? '-seal' : ''}.json`);
}

function sealRecord(intake: Intake, raw: string) {
  return { schemaVersion: 1, task: intake.task, intakeSha256: intake.sha256, executionSha256: sha256(raw) };
}

function checkSeal(intake: Intake, expected: ReturnType<typeof sealRecord>): void {
  const raw = readPrivate(executionPath(intake, true), 'Execution binding seal');
  if (!isDeepStrictEqual(json(raw, 'Execution binding seal'), expected)) {
    throw new InvalidInput('The execution binding differs from the explicitly selected route.');
  }
}

export function bindOnce(intake: Intake, expected: Binding): string {
  const path = executionPath(intake), sealPath = executionPath(intake, true);
  let raw: string;
  if (present(path)) {
    raw = readPrivate(path, 'Execution binding');
    if (!isDeepStrictEqual(json(raw, 'Execution binding'), expected)) {
      throw new RecordError('This task is already bound to a different intake, workspace, owner or implementation method.');
    }
  } else {
    if (present(sealPath)) throw new RecordError('The sealed execution record is missing.');
    raw = pretty(expected);
    savePrivate(intake.records, `${intake.task}.execution.json`, raw);
  }
  const seal = sealRecord(intake, raw);
  if (present(sealPath)) checkSeal(intake, seal);
  else savePrivate(intake.records, `${intake.task}.execution-seal.json`, pretty(seal));
  return raw;
}

export function validatedSelection(intake: Intake, raw: string, localOnly = true): Binding {
  const selected = object(json(raw, 'Execution binding'), BINDING_KEYS, 'Execution binding');
  if (selected.method !== 'native' && selected.method !== 'pstack') {
    throw new InvalidInput('Implementation method must be native or pstack.');
  }
  const options: Record<string, string> = { '--method': selected.method };
  if (selected.owner === 'registered-session') {
    const session = selected.session;
    if (!session || typeof session !== 'object' || Array.isArray(session)) {
      throw new InvalidInput('A registered execution binding needs its original session.');
    }
    options['--session'] = descriptiveText('sessionPath' in session ? session.sessionPath : undefined, 'Registered session path');
  }
  if (selected.method === 'pstack') {
    const playbook = object(selected.playbook, ['name', 'path', 'version', 'sha256'], 'Execution playbook');
    options['--pstack-root'] = dirname(dirname(dirname(descriptiveText(playbook.path, 'Selected playbook path'))));
    options['--skill'] = descriptiveText(playbook.name, 'Selected playbook name');
  }
  const expected = binding(options, intake, localOnly);
  if (!isDeepStrictEqual(selected, expected)) {
    throw new InvalidInput('Execution binding does not match this intake and its selected route.');
  }
  return expected;
}

export function validated(intake: Intake, localOnly = true): [Binding, string] {
  const raw = readPrivate(executionPath(intake), 'Execution binding');
  const seal = sealRecord(intake, raw);
  checkSeal(intake, seal);
  return [validatedSelection(intake, raw, localOnly), seal.executionSha256];
}

export async function route(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return USAGE;
  const options = argumentsFor(args);
  const intake = intakeSnapshot(options['--intake']!);
  return withTask(intake, () => bindOnce(intake, binding(options, intake)));
}
