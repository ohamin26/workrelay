import { Delivery, type DeliveryObserver } from './delivery.js';
import { CLAUDE_LIVE_TOOL, claudeLiveArgv, runLiveClaude } from './live-claude.js';
import { CODEX_LIVE_TOOL, codexLiveArgv, runLiveCodex } from './live-codex.js';
import { Interrupted, type ManagedProcess, type ProcessOptions } from './process.js';

export type Provider = 'codex' | 'claude';
export type Outcome = 'completed' | 'needs_input' | 'interrupted' | 'cancelled' | 'failed';
export type LiveOutcome = Exclude<Outcome, 'completed'> | { marker: unknown };
type ProcessResult = { code: number | null; signal: NodeJS.Signals | null; stdout: string };

type Frame = Record<string, unknown>;
function frame(value: unknown): value is Frame {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function strip(text: string): string {
  return text.replace(/^[\0\t-\r ]+|[\0\t-\r ]+$/g, '');
}

function marker(value: unknown): Outcome {
  if (typeof value !== 'string') return 'failed';
  switch (strip(value)) {
    case 'WORKRELAY_DONE': return 'completed';
    case 'WORKRELAY_NEEDS_INPUT': return 'needs_input';
    default: return 'failed';
  }
}

export function argv(provider: Provider): string[] {
  switch (provider) {
    case 'codex': return [
      'codex', '--no-daemon', '-a', 'never', 'exec', '--sandbox', 'workspace-write', '--ephemeral', '--json',
      '--ignore-user-config', '--disable', 'hooks', '--disable', 'apps', '--disable', 'plugins',
      '--disable', 'multi_agent', '--disable', 'multi_agent_v2', '--disable', 'memories',
      '-c', 'mcp_servers={}', '-c', 'web_search="disabled"',
      '-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.writable_roots=[]',
      '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
      '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-',
    ];
    case 'claude': return [
      'claude', '--print', '--output-format', 'json', '--no-session-persistence',
      '--restricted', '--permission-mode', 'dontAsk',
      '--tools', 'Read,Glob,Grep,Edit,Write', '--allowedTools', 'Edit(*),Write(*)',
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--', 'Follow the WorkRelay task instructions supplied on stdin.',
    ];
    default: throw new TypeError('Unknown supervised agent provider.');
  }
}

function codexOutcome({ code, stdout }: ProcessResult): Outcome {
  if (code !== 0) return 'failed';
  let message: unknown;
  let completed = false;
  for (const line of stdout.split('\n')) {
    if (!strip(line)) continue;
    const event: unknown = JSON.parse(line);
    if (!frame(event) || typeof event.type !== 'string' || completed) return 'failed';
    if (event.type === 'error' || event.type === 'turn.failed') return 'failed';
    if (event.type === 'item.completed') {
      if (!frame(event.item)) return 'failed';
      if (event.item.type === 'agent_message') message = event.item.text;
    }
    if (event.type === 'turn.completed') completed = true;
  }
  return completed ? marker(message) : 'failed';
}

function claudeOutcome({ code, stdout }: ProcessResult): Outcome {
  if (!strip(stdout)) {
    if (code === 130) return 'cancelled';
    if (code === 143) return 'interrupted';
  }
  const event: unknown = JSON.parse(stdout);
  if (!frame(event) || event.type !== 'result') return 'failed';
  const denials = Object.hasOwn(event, 'permission_denials') ? event.permission_denials : [];
  if (!Array.isArray(denials)) return 'failed';
  if (denials.length) return 'needs_input';
  if (code !== 0 || event.subtype !== 'success' || event.is_error !== false) return 'failed';
  return marker(event.result);
}

export function outcome(provider: Provider, result: ProcessResult): Outcome {
  if (provider !== 'codex' && provider !== 'claude') throw new TypeError('Unknown supervised agent provider.');
  if (result.signal) {
    if (result.signal === 'SIGINT') return 'cancelled';
    if (['SIGHUP', 'SIGTERM', 'SIGKILL'].includes(result.signal)) return 'interrupted';
    return 'failed';
  }
  try {
    return provider === 'codex' ? codexOutcome(result) : claudeOutcome(result);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return 'failed';
  }
}

export function liveTool(provider: Provider): string {
  switch (provider) {
    case 'codex': return CODEX_LIVE_TOOL;
    case 'claude': return CLAUDE_LIVE_TOOL;
    default: throw new TypeError('Unknown supervised agent provider.');
  }
}

export async function liveTurn(
  provider: Provider,
  runner: ManagedProcess,
  workspace: string,
  prompt: string,
  verify: () => Promise<string>,
  observe?: DeliveryObserver,
  options?: ProcessOptions,
): Promise<Outcome | 'unknown_delivery'> {
  const delivery = new Delivery(observe);
  const processOptions = { ...options, onExit: delivery.exit };
  try {
    let result: LiveOutcome;
    switch (provider) {
      case 'codex':
        result = await runner.converse(codexLiveArgv(), io => runLiveCodex(io, workspace, prompt, verify, delivery), processOptions);
        break;
      case 'claude':
        result = await runner.converse(claudeLiveArgv(), io => runLiveClaude(io, workspace, prompt, verify, delivery), processOptions);
        break;
      default: throw new TypeError('Unknown supervised agent provider.');
    }
    return typeof result === 'object' ? marker(result.marker) : result;
  } catch (error) {
    // A signal confirms process exit. Between a live write and its receipt
    // the provider may already have accepted the turn. Never repeat it.
    if (error instanceof Interrupted) return delivery.unconfirmed ? 'unknown_delivery' : 'interrupted';
    throw error;
  } finally {
    delivery.finish();
  }
}
