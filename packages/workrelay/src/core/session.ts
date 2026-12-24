import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { geteuid } from 'node:process';
import {
  descriptiveText, INPUT_LIMIT, InvalidInput, json, present, readPrivate,
  readRegular, sha256, type Fields,
} from '../storage/files.js';
import type { Intake } from './intake.js';
import { parsePlainYaml, YamlError } from './yaml.js';

const LEGACY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?![\s\S])/;
const CONTROL = /\p{Cc}/u;
const GIT_OVERRIDES = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR',
  'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM',
];
const WORKTREE_MISMATCH = 'The linked Git checkout, repo and branch do not match the registered session.';

export type RegisteredSession = {
  sessionPath: string; sessionSha256: string; repo: string; repoPath: string; worktreePath: string;
  promptPath: string; promptSha256: string; logDir: string; summaryPath: string;
  agent: string; branch: string; tmuxSession: string;
};

function fields(value: unknown): Fields | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && LEGACY_ID.test(value);
}

function inputPath(path: unknown, label: string, kind: 'file' | 'directory'): string {
  if (typeof path !== 'string' || !path.startsWith(sep) || CONTROL.test(path)) {
    throw new InvalidInput(`${label} must be an absolute path.`);
  }
  const stat = lstatSync(path);
  const correctType = kind === 'directory' ? stat.isDirectory() : stat.isFile();
  if (!correctType || stat.uid !== geteuid?.() || (stat.mode & 0o022) !== 0) {
    throw new InvalidInput(`${label} must be an existing user-owned ${kind}, not writable by others.`);
  }
  return realpathSync(path);
}

function containedPath(path: unknown, parent: string, label: string, kind: 'file' | 'directory', allowRoot = false): string {
  const real = inputPath(path, label, kind);
  if (real === parent ? allowRoot : real.startsWith(parent === sep ? sep : parent + sep)) return real;
  throw new InvalidInput(`${label} is outside its configured directory.`);
}

function expandPath(path: string, base: string): string {
  if (path === '~') return homedir();
  return path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : resolve(base, path);
}

function configuredPaths(config: unknown, configPath: string, repo: string) {
  const data = fields(config);
  const workspace = fields(data?.workspace);
  const repoConfig = fields(fields(data?.repos)?.[repo]);
  if (data?.version !== 1 || !workspace || !repoConfig) {
    throw new InvalidInput('Session configuration must contain a version 1 workspace and the registered repo.');
  }
  const root = inputPath(expandPath(descriptiveText(workspace.root, 'Workspace root'), dirname(configPath)),
    'Workspace root', 'directory');
  const label = 'Configured workspace subdirectory';
  const directory = (key: string, parent: string) => containedPath(
    expandPath(descriptiveText(workspace[key], label), root), parent, label, 'directory', true);
  const worktreesDir = directory('worktreesDir', root);
  const promptsDir = directory('promptsDir', root);
  const logsDir = directory('logsDir', root);
  const sessionsDir = directory('sessionsDir', logsDir);
  const repoRelative = descriptiveText(repoConfig.path, 'Configured repo path');
  if (repoRelative.startsWith(sep)) throw new InvalidInput('Configured repo path must be relative to the workspace.');
  const repoPath = containedPath(expandPath(repoRelative, root), root, 'Configured repo path', 'directory', true);
  return { worktreesDir, promptsDir, logsDir, sessionsDir, repoPath };
}

function chomp(value: string): string {
  return value.replace(/(?:\r\n|\n|\r)$/, '');
}

function gitMetadata(path: string): string {
  const value = chomp(readRegular(path, 8192, 'Git worktree metadata'));
  if (CONTROL.test(value)) throw new InvalidInput('Git worktree metadata is malformed.');
  return value;
}

function gitDirectory(path: string): string {
  const entry = join(path, '.git');
  if (lstatSync(entry).isDirectory()) return realpathSync(entry);
  const pointer = /^gitdir: (.+)$/.exec(gitMetadata(entry));
  if (!pointer) throw new InvalidInput('The linked checkout is missing its Git directory.');
  return realpathSync(expandPath(pointer[1]!, path));
}

function commonDirectory(gitDir: string): string {
  const path = join(gitDir, 'commondir');
  return present(path) ? realpathSync(expandPath(gitMetadata(path), gitDir)) : gitDir;
}

function verifyLocalWorktree(repo: string, checkout: string, branch: string): void {
  const entry = join(checkout, '.git');
  const gitDir = gitDirectory(checkout);
  const common = commonDirectory(gitDirectory(repo));
  if (checkout === repo || !lstatSync(entry).isFile() || dirname(gitDir) !== join(common, 'worktrees') ||
      commonDirectory(gitDir) !== common ||
      realpathSync(expandPath(gitMetadata(join(gitDir, 'gitdir')), gitDir)) !== entry ||
      gitMetadata(join(gitDir, 'HEAD')) !== `ref: refs/heads/${branch}`) {
    throw new InvalidInput(WORKTREE_MISMATCH);
  }
}

function verifyWorktree(repo: string, checkout: string, branch: string): void {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const name of GIT_OVERRIDES) delete env[name];
  const git = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-C', cwd, '-c', 'core.fsmonitor=false', ...args,
  ], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: INPUT_LIMIT, timeout: 15_000 });
  try {
    if (checkout === repo || !lstatSync(join(checkout, '.git')).isFile() ||
        chomp(git(repo, 'rev-parse', '--show-toplevel')) !== repo ||
        chomp(git(checkout, 'rev-parse', '--show-toplevel')) !== checkout ||
        chomp(git(checkout, 'symbolic-ref', '--quiet', 'HEAD')) !== `refs/heads/${branch}` ||
        realpathSync(chomp(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'))) !==
          realpathSync(chomp(git(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')))) {
      throw new InvalidInput(WORKTREE_MISMATCH);
    }
    const expected = [`worktree ${checkout}`, `branch refs/heads/${branch}`];
    const rows = git(repo, 'worktree', 'list', '--porcelain', '-z').split('\0\0');
    if (!rows.some(row => {
      const values = row.split('\0');
      return expected.every(field => values.includes(field)) &&
        !values.some(value => value === 'prunable' || value.startsWith('prunable '));
    })) {
      throw new InvalidInput('The worktree is not registered under the recorded branch.');
    }
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('Cannot verify the linked Git worktree for the registered session.');
  }
}

function promptDigest(path: string, source: Intake['source']): string {
  const prompt = readRegular(path, INPUT_LIMIT, 'Registered prompt');
  const digest = sha256(prompt);
  if (source.type === 'file' && digest === source.sha256) return digest;
  const header = /^## Automated request \/ 자동 요청\n/m.exec(prompt);
  if (header) {
    const remainder = prompt.slice(header.index + header[0].length);
    const section = /^### User request \/ 사용자 요청\n\n/m.exec(remainder);
    if (section) {
      const request = remainder.slice(section.index + section[0].length);
      if (sha256(request) === source.sha256 || sha256(request.replace(/\n$/, '')) === source.sha256) return digest;
    }
  }
  throw new InvalidInput('The registered prompt does not match the intake source. Use the original request or prompt file.');
}

export function resolveSession(file: string, intake: Intake, localOnly: boolean): RegisteredSession {
  try {
    const sessionPath = inputPath(file, 'Session record', 'file');
    const raw = readPrivate(sessionPath, 'Session record');
    const session = fields(json(raw, 'Session record'));
    if (session?.version !== 1 || session.taskSlug !== intake.task || !identifier(intake.task)) {
      throw new InvalidInput('Session version or task does not match the intake.');
    }
    const { repo, agent } = session;
    if (!identifier(repo) || !identifier(agent)) throw new InvalidInput('Invalid registered repo or agent identifier.');
    const branch = descriptiveText(session.branch, 'Registered branch');
    const tmuxSession = descriptiveText(session.tmuxSession, 'Registered session name');
    const configPath = inputPath(session.configPath, 'Session configuration', 'file');
    const config = parsePlainYaml(readRegular(configPath, INPUT_LIMIT, 'Session configuration'));
    const roots = configuredPaths(config, configPath, repo);
    if (sessionPath !== join(roots.sessionsDir, repo, `${agent}-${intake.task}.json`)) {
      throw new InvalidInput('Use the original configured session record for this repo and task.');
    }
    const repoPath = inputPath(session.repoPath, 'Registered repo path', 'directory');
    if (repoPath !== roots.repoPath) {
      throw new InvalidInput('Registered repo path does not match the workspace configuration.');
    }
    const worktreePath = containedPath(session.worktreePath, roots.worktreesDir, 'Registered worktree', 'directory');
    if (intake.workspace.mode !== 'worktree' || worktreePath !== intake.workspace.path) {
      throw new InvalidInput('Registered worktree does not match the workspace in the intake.');
    }
    verifyLocalWorktree(repoPath, worktreePath, branch);
    if (!localOnly) verifyWorktree(repoPath, worktreePath, branch);
    const promptPath = containedPath(session.promptPath, roots.promptsDir, 'Registered prompt', 'file');
    const promptSha256 = promptDigest(promptPath, intake.source);
    const logDir = containedPath(session.logDir, roots.logsDir, 'Registered log directory', 'directory');
    const summaryPath = containedPath(session.summaryPath, logDir, 'Registered summary', 'file');
    return { sessionPath, sessionSha256: sha256(raw), repo, repoPath, worktreePath, promptPath, promptSha256,
      logDir, summaryPath, agent, branch, tmuxSession };
  } catch (error) {
    if (error instanceof YamlError) throw new InvalidInput('Cannot read the registered session configuration as plain YAML.');
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('Cannot locate the original registered session artifacts.');
  }
}
