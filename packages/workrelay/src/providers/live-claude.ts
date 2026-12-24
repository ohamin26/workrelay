import type { DeliveryObserver, LiveOutcome } from './agent.js';
import type { Conversation } from './process.js';

const SERVER = 'workrelay';
const TOOL = 'verify';
export const CLAUDE_LIVE_TOOL = `mcp__${SERVER}__${TOOL}`;
const FILE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];
const INIT_ID = 'workrelay-initialize';
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Frame = Record<string, unknown>;

function frame(value: unknown): value is Frame {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function empty(value: unknown): boolean {
  return frame(value) && Object.keys(value).length === 0;
}

export function claudeLiveArgv(): string[] {
  return [
    'claude', '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--no-session-persistence', '--restricted', '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--tools', FILE_TOOLS.join(','), '--allowedTools', `Edit(*),Write(*),${CLAUDE_LIVE_TOOL}`,
    '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { [SERVER]: { type: 'sdk', name: SERVER } } }),
  ];
}

// MCP runs on the restricted Claude control stream. It starts no server
// process and can request only the host's zero-argument verification tool.
class Session {
  private readonly seenRequests = new Set<string>();
  private readonly seenCalls = new Set<number | string>();
  private readonly seenToolUses = new Set<string>();
  private session?: string;
  private acknowledged = false;
  private promptSent = false;
  private listed = false;
  private initialized = false;

  constructor(
    private readonly io: Conversation, private readonly workspace: string, private readonly verify: () => Promise<string>,
    private readonly observe?: DeliveryObserver,
  ) {}

  async run(prompt: string): Promise<LiveOutcome> {
    await this.io.sendJson({ type: 'control_request', request_id: INIT_ID,
      request: { subtype: 'initialize', sdkMcpServers: [SERVER] } });
    for (;;) {
      const message = await this.io.readJson();
      if (!frame(message)) return 'failed';
      switch (message.type) {
        case 'control_request':
          if (!await this.respondToControl(message)) return 'failed';
          break;
        case 'control_response':
          if (this.promptSent || !await this.sendPrompt(message.response, prompt)) return 'failed';
          break;
        case 'system':
          if (message.subtype === 'init' && !await this.activate(message)) return 'failed';
          break;
        case 'assistant':
          if (this.session && message.session_id === this.session &&
              frame(message.message) && message.message.role === 'assistant' && Array.isArray(message.message.content)) {
            await this.acknowledge();
          }
          break;
        case 'result': return this.outcome(message);
        case 'control_cancel_request':
        case 'error': return 'failed';
      }
    }
  }

  private async sendPrompt(response: unknown, prompt: string): Promise<boolean> {
    if (!frame(response) || response.request_id !== INIT_ID || response.subtype !== 'success') return false;
    await this.io.sendJson({
      type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: prompt },
    });
    this.promptSent = true;
    return true;
  }

  private async activate(message: Frame): Promise<boolean> {
    if (this.session || !this.promptSent || !this.listed) return false;
    if (typeof message.session_id !== 'string' || !message.session_id ||
        message.cwd !== this.workspace || message.permissionMode !== 'dontAsk') return false;
    const tools = message.tools;
    const expected = [...FILE_TOOLS, CLAUDE_LIVE_TOOL];
    if (!Array.isArray(tools) || tools.length !== expected.length || !expected.every(tool => tools.includes(tool))) return false;
    if (!Array.isArray(message.mcp_servers) || message.mcp_servers.length !== 1) return false;
    const [server] = message.mcp_servers;
    if (!frame(server) || server.name !== SERVER || server.status !== 'connected' || server.source !== 'sdk') return false;
    this.session = message.session_id;
    await this.observe?.({ sessionId: this.session, stage: 'session' });
    return true;
  }

  private async acknowledge(): Promise<void> {
    if (!this.session || this.acknowledged) return;
    await this.observe?.({ sessionId: this.session, stage: 'acknowledged' });
    this.acknowledged = true;
  }

  private async outcome(message: Frame): Promise<LiveOutcome> {
    if (!this.session || message.session_id !== this.session) return 'failed';
    const denials = message.permission_denials;
    if (!Array.isArray(denials)) return 'failed';
    if (message.subtype === 'success' && message.is_error === false) await this.acknowledge();
    if (denials.length) return 'needs_input';
    if (message.subtype !== 'success' || message.is_error !== false) return 'failed';
    return { marker: message.result };
  }

  private async respondToControl(message: Frame): Promise<boolean> {
    const { request_id: id, request } = message;
    if (typeof id !== 'string' || !id || this.seenRequests.has(id)) return false;
    if (!frame(request) || request.subtype !== 'mcp_message' || request.server_name !== SERVER) return false;
    const mcp = request.message;
    if (!frame(mcp) || mcp.jsonrpc !== '2.0') return false;

    this.seenRequests.add(id);
    const result = await this.mcpResult(mcp);
    if (!result) return false;
    const reply: Frame = { jsonrpc: '2.0', result };
    if (Object.hasOwn(mcp, 'id')) reply.id = mcp.id;
    await this.io.sendJson({
      type: 'control_response',
      response: { subtype: 'success', request_id: id, response: { mcp_response: reply } },
    });
    return true;
  }

  private async mcpResult(message: Frame): Promise<Frame | undefined> {
    if (message.method === 'notifications/initialized') {
      return this.initialized && !Object.hasOwn(message, 'id') ? {} : undefined;
    }
    const { id, params } = message;
    if (!((typeof id === 'number' && Number.isSafeInteger(id)) || typeof id === 'string') || this.seenCalls.has(id)) return;
    this.seenCalls.add(id);
    switch (message.method) {
      case 'initialize':
        if (this.initialized || !frame(params) || !VERSIONS.some(version => version === params.protocolVersion)) return;
        this.initialized = true;
        return { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
          serverInfo: { name: SERVER, version: '1' } };
      case 'tools/list':
        if (!this.initialized || (params != null && !empty(params))) return;
        this.listed = true;
        return { tools: [{ name: TOOL, description: 'Ask WorkRelay to independently verify the current task. Takes no arguments.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] };
      case 'tools/call': {
        if (!this.session || !frame(params) ||
            Object.keys(params).some(key => !['name', 'arguments', '_meta'].includes(key)) ||
            params.name !== TOOL || !empty(params.arguments) || !this.acceptToolUse(params._meta)) return;
        const content = await this.verify();
        if (typeof content !== 'string') return;
        return { content: [{ type: 'text', text: content }] };
      }
    }
  }

  private acceptToolUse(meta: unknown): boolean {
    if (meta == null) return true;
    if (!frame(meta)) return false;
    if (!Object.hasOwn(meta, 'claudecode/toolUseId')) return true;
    const id = meta['claudecode/toolUseId'];
    if (typeof id !== 'string' || !id || this.seenToolUses.has(id)) return false;
    this.seenToolUses.add(id);
    return true;
  }
}

export async function runLiveClaude(
  io: Conversation, workspace: string, prompt: string, verify: () => Promise<string>, observe?: DeliveryObserver,
): Promise<LiveOutcome> {
  return new Session(io, workspace, verify, observe).run(prompt);
}
