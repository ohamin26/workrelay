import { spawnSync } from 'node:child_process';

const GIT_OVERRIDES = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR',
  'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM',
];
const TRANSPORT_LIMITS = { timeout: 60_000, maxBuffer: 16 * 1024 * 1024, shell: false };

export class Blocked extends Error {}
export class ApiFailure extends Blocked {
  constructor(readonly httpStatus: number | null) {
    super(httpStatus ? `GitHub lookup failed (HTTP ${httpStatus}). Check access and retry.` :
      'GitHub request failed. Check gh authentication and connectivity before retrying.');
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function gitRead(checkout: string, args: string[]): string {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' } as NodeJS.ProcessEnv;
  for (const name of GIT_OVERRIDES) delete env[name];
  const result = spawnSync('git', ['-C', checkout, '-c', 'core.fsmonitor=false', ...args], {
    ...TRANSPORT_LIMITS, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Blocked('Git is required to verify the worktree and origin.');
  if (result.error || result.status !== 0) throw new Blocked('Cannot verify the local Git worktree or origin configuration.');
  return result.stdout;
}

function parseResponse(bytes: Buffer): unknown {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const result: unknown = JSON.parse(raw);
    const stack: Set<string>[] = [];
    // JSON.parse validates grammar but keeps the last duplicate. Refuse
    // ambiguous remote identity and check evidence before any mutation.
    for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
      const token = match[0];
      if (token === '{' || token === '[') stack.push(new Set());
      else if (token === '}' || token === ']') stack.pop();
      else if (/^[ \t\r\n]*:/.test(raw.slice(match.index + token.length))) {
        const key: string = JSON.parse(token);
        const keys = stack.at(-1);
        if (!keys || keys.has(key)) throw new Error('Duplicate field');
        keys.add(key);
      }
    }
    return result;
  } catch {
    throw new Blocked('GitHub returned an invalid response. Do not create a replacement PR.');
  }
}

/** Caller supplies complete CLI arguments, including an explicit repo for PR commands. */
export function githubCli(args: string[], input = ''): unknown {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' };
  const result = spawnSync('gh', args, { ...TRANSPORT_LIMITS, env, input, stdio: ['pipe', 'pipe', 'pipe'] });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Blocked('GitHub CLI (gh) is required to reconcile a pull request.');
  if (result.error || result.status !== 0) {
    const code = /\(HTTP ([1-5][0-9]{2})\)/.exec(result.stderr?.toString('utf8') ?? '')?.[1];
    throw new ApiFailure(code ? Number(code) : null);
  }
  return parseResponse(result.stdout);
}

export function githubApi(args: string[], input = ''): unknown {
  return githubCli(['api', '--hostname', 'github.com', ...args], input);
}
