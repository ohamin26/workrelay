'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const workspace = '/private/fixture';
const prompt = 'Private task requested by the operator';
const verdict = '{"status":"provisional_pass"}';
let temporary;
let agent;

before(() => {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-agent-protocol-'));
  const bundle = path.join(temporary, 'agent.cjs');
  buildSync({
    absWorkingDir: root,
    stdin: { contents: [
      "export * from './packages/workrelay/src/providers/agent.ts';",
      "export { Interrupted } from './packages/workrelay/src/providers/process.ts';",
    ].join('\n'), loader: 'ts', resolveDir: root },
    platform: 'node', target: 'node22', bundle: true, format: 'cjs', outfile: bundle,
  });
  agent = require(bundle);
});
after(() => { if (temporary) fs.rmSync(temporary, { recursive: true, force: true }); });

const codexFinished = (text, before = [], after = []) => [...before,
  { type: 'item.completed', item: { type: 'agent_message', text } },
  { type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 3 } },
  ...after,
].map(row => JSON.stringify(row)).join('\n');
const claudeFinished = (changes = {}) => JSON.stringify({
  type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE', ...changes,
});
const exited = (stdout = '', code = 0, signal = null) => ({ code, signal, stdout });

test('non-interactive commands preserve explicit provider restrictions', () => {
  const codex = agent.argv('codex');
  assert.deepEqual(codex.slice(0, 9),
    ['codex', '--no-daemon', '-a', 'never', 'exec', '--sandbox', 'workspace-write', '--ephemeral', '--json']);
  assert.equal(codex.at(-1), '-');
  for (const flag of ['--ignore-user-config', 'mcp_servers={}', 'web_search="disabled"',
    'sandbox_workspace_write.network_access=false', 'sandbox_workspace_write.writable_roots=[]',
    'sandbox_workspace_write.exclude_slash_tmp=true', 'sandbox_workspace_write.exclude_tmpdir_env_var=true']) {
    assert.ok(codex.includes(flag), flag);
  }
  const claude = agent.argv('claude');
  assert.equal(claude[0], 'claude');
  assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,Glob,Grep,Edit,Write');
  assert.equal(claude[claude.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(claude[claude.indexOf('--mcp-config') + 1], '{"mcpServers":{}}');
  assert.ok(claude.includes('--restricted') && claude.includes('--no-session-persistence'));
  assert.ok(!claude.includes('--dangerously-skip-permissions') && !codex.includes('--trust'));
  assert.throws(() => agent.argv('other'), /Unknown supervised agent provider/);
});

test('non-interactive output requires exact final markers and trustworthy terminal events', () => {
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_DONE\n'))), 'completed');
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_NEEDS_INPUT'))), 'needs_input');
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_DONE', [], [{ type: 'turn.started' }]))), 'failed');
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_DONE', [{ type: 'turn.failed' }]))), 'failed');
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_DONE'), 1)), 'failed');
  assert.equal(agent.outcome('codex', exited(codexFinished('WORKRELAY_DONE').split('\n')[0])), 'failed');
  assert.equal(agent.outcome('codex', exited(codexFinished('reported WORKRELAY_DONE'))), 'failed');
  assert.equal(agent.outcome('claude', exited(claudeFinished())), 'completed');
  assert.equal(agent.outcome('claude', exited(claudeFinished({ permission_denials: ['denied'] }), 1)), 'needs_input');
  assert.equal(agent.outcome('claude', exited(claudeFinished({ permission_denials: false }))), 'failed');
  assert.equal(agent.outcome('claude', exited(claudeFinished({ is_error: true }))), 'failed');
  assert.equal(agent.outcome('claude', exited(claudeFinished({ subtype: 'error_max_turns' }))), 'failed');
  assert.equal(agent.outcome('claude', exited('invalid JSON')), 'failed');
});

test('non-interactive signals and provider exit codes distinguish interruption and cancellation', () => {
  for (const provider of ['codex', 'claude']) {
    assert.equal(agent.outcome(provider, exited('', null, 'SIGINT')), 'cancelled');
    for (const signal of ['SIGHUP', 'SIGTERM', 'SIGKILL']) {
      assert.equal(agent.outcome(provider, exited('', null, signal)), 'interrupted');
    }
    assert.equal(agent.outcome(provider, exited('', null, 'SIGPIPE')), 'failed');
  }
  assert.equal(agent.outcome('claude', exited('', 130)), 'cancelled');
  assert.equal(agent.outcome('claude', exited('', 143)), 'interrupted');
  assert.equal(agent.outcome('claude', exited(claudeFinished(), 143)), 'failed');
  assert.equal(agent.outcome('codex', exited('', 143)), 'failed');
});

async function live(provider, frames, expected, expectedChecks, exit) {
  let argv;
  let cursor = 0;
  let checks = 0;
  const sent = [];
  const observed = [];
  const started = [];
  const runner = {
    async converse(args, callback, options) {
      argv = args;
      options.onStart(42, 41);
      try {
        return await callback({
          async sendJson(message, onWrite) {
            onWrite?.('attempted');
            sent.push(message);
            onWrite?.('written');
          },
          async readJson() {
            assert.ok(cursor < frames.length, 'unexpected read past the scripted stream');
            const frame = frames[cursor++];
            if (frame instanceof Error) throw frame;
            return frame;
          },
        });
      } finally {
        if (exit) options.onExit(exit);
      }
    },
  };
  const result = await agent.liveTurn(provider, runner, workspace, prompt, async (...args) => {
    assert.equal(args.length, 0, 'model controls the verifier arguments');
    return ++checks === 1 ? verdict : '{"status":"repair"}';
  }, evidence => { observed.push(evidence); }, { onStart(...ids) { started.push(ids); } });
  assert.equal(result, expected);
  assert.equal(checks, expectedChecks);
  assert.ok(!JSON.stringify(observed).includes(prompt));
  assert.deepEqual(started, [[42, 41]]);
  return { argv, sent, observed };
}

const promptWrite = [{ stage: 'prompt_write_attempted' }, { stage: 'prompt_written' }];
const unconfirmed = { stage: 'delivery_unconfirmed' };

const codexSandbox = {
  type: 'workspaceWrite', writableRoots: [workspace], networkAccess: false,
  excludeTmpdirEnvVar: true, excludeSlashTmp: true,
};
function codexReady(changes = {}) {
  return [
    { id: 1, result: {} },
    { id: 2, result: { config: { mcp_servers: {
      executable: { enabled: true, command: '/private/secret-command' },
      remote: { enabled: true, url: 'https://example.invalid/private-key' },
    } } } },
    { id: 3, result: { thread: { id: 'thread-1', cwd: workspace, ephemeral: true }, sandbox: codexSandbox,
      approvalPolicy: 'never', modelProvider: 'openai', runtimeWorkspaceRoots: [workspace], ...changes } },
    { id: 4, result: { turn: { id: 'turn-1' } } },
  ];
}
const codexCall = (id = 10, params = {}) => ({
  id, method: 'item/tool/call', params: {
    threadId: 'thread-1', turnId: 'turn-1', tool: 'workrelay_verify', callId: 'call-' + id,
    namespace: null, arguments: {}, ...params,
  },
});
const codexMessage = (text, thread = 'thread-1') => ({
  method: 'item/completed', params: { threadId: thread, turnId: 'turn-1', item: { type: 'agentMessage', text } },
});
const codexEnd = (status = 'completed', turn = 'turn-1') =>
  ({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: turn, status } } });

test('Codex sends the task only after proving policy and returns independent tool responses', async () => {
  const { argv, sent, observed } = await live('codex',
    [...codexReady(), codexCall(), codexCall(11), codexMessage('WORKRELAY_DONE'), codexEnd()], 'completed', 2);
  assert.deepEqual(argv.slice(0, 4), ['codex', '--no-daemon', 'app-server', '--stdio']);
  assert.ok(argv.includes('approval_policy="never"'));
  assert.deepEqual(sent[3].params.config.mcp_servers, {
    executable: { command: '/usr/bin/false', args: [], enabled: false, required: false },
    remote: { url: 'http://127.0.0.1:1', enabled: false, required: false },
  });
  assert.deepEqual(sent[3].params.dynamicTools.map(tool => tool.name), [agent.liveTool('codex')]);
  assert.deepEqual(sent[4].params.sandboxPolicy, codexSandbox);
  assert.deepEqual(sent[4].params.input, [{ type: 'text', text: prompt }]);
  assert.deepEqual(sent[5], { id: 10, result: { success: true, contentItems: [{ type: 'inputText', text: verdict }] } });
  assert.deepEqual(observed, [
    { sessionId: 'thread-1', stage: 'session' },
    ...promptWrite,
    { sessionId: 'thread-1', turnId: 'turn-1', stage: 'acknowledged' },
  ]);
});

test('Codex queues early requests until the turn is bound and limits queued events', async () => {
  const ready = codexReady();
  const prefix = ready.slice(0, -1);
  const tail = [ready.at(-1), codexMessage('WORKRELAY_DONE'), codexEnd()];
  await live('codex', [...prefix, codexCall(4), ...tail], 'completed', 1);
  await live('codex', [...prefix, codexCall(4, { turnId: 'unbound' }), ...tail], 'failed', 0);
  await live('codex', [...prefix, ...Array(129).fill(codexCall(4))], 'failed', 0);
});

test('Codex refuses duplicate requests, unsafe arguments and unapproved runtime settings', async () => {
  const prefix = codexReady();
  for (const request of [codexCall(7, { threadId: 'unrelated' }), codexCall(7, { tool: 'unknown' }),
    codexCall(7, { namespace: 'unexpected' }), codexCall(7, { arguments: { command: 'unapproved' } })]) {
    await live('codex', [...prefix, request], 'failed', 0);
  }
  await live('codex', [...prefix, codexCall(), codexCall()], 'failed', 1);
  await live('codex', [...prefix, codexCall(), codexCall(11, { callId: 'call-10' })], 'failed', 1);
  await live('codex', [...prefix, { ...codexCall(), method: 'item/permissions/requestApproval' }], 'needs_input', 0);
  for (const changes of [{ approvalPolicy: 'on-request' }, { modelProvider: 'unknown' },
    { runtimeWorkspaceRoots: [workspace, '/unrelated'] }, { sandbox: { ...codexSandbox, networkAccess: true } }]) {
    const failed = await live('codex', codexReady(changes), 'failed', 0);
    assert.equal(failed.sent.length, 4);
    assert.deepEqual(failed.observed, []);
  }
});

test('Codex requires a completion marker bound to the active turn after its last verification', async () => {
  const prefix = codexReady();
  await live('codex', [...prefix, codexMessage('WORKRELAY_DONE', 'unrelated'), codexEnd()], 'failed', 0);
  await live('codex', [...prefix, codexMessage('WORKRELAY_DONE'), codexEnd('completed', 'unrelated')], 'failed', 0);
  await live('codex', [...prefix, codexMessage('WORKRELAY_DONE'), codexCall(), codexEnd()], 'failed', 1);
  await live('codex', [...prefix, codexEnd('interrupted')], 'interrupted', 0);
});

function claudeRequest(id, method, params, rpcId = id) {
  const message = { jsonrpc: '2.0', method };
  if (rpcId !== null) message.id = rpcId;
  if (params !== undefined) message.params = params;
  return { type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'workrelay', message } };
}
const claudeTool = (id, args = {}, toolUseId = 'toolu-' + id) => claudeRequest(id, 'tools/call',
  { name: 'verify', arguments: args, _meta: { 'claudecode/toolUseId': toolUseId } });
function claudeReady(changes = {}) {
  return [
    claudeRequest('initialize', 'initialize', { protocolVersion: '2025-11-25' }),
    { type: 'control_response', response: { request_id: 'workrelay-initialize', subtype: 'success' } },
    claudeRequest('notification', 'notifications/initialized', undefined, null),
    claudeRequest('list', 'tools/list'),
    { type: 'system', subtype: 'init', session_id: 'current-session', cwd: workspace, permissionMode: 'dontAsk',
      tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'mcp__workrelay__verify'],
      mcp_servers: [{ name: 'workrelay', status: 'connected', source: 'sdk' }], ...changes },
  ];
}
test('a rejected workspace has no confirmed session even when task text was written', async () => {
  const codex = codexReady();
  codex[2].result.thread.cwd = workspace + '-other';
  const claude = claudeReady({ cwd: workspace + '-other' });
  for (const [provider, frames, writes] of [['codex', codex, []], ['claude', claude, ['user']]]) {
    const { sent, observed } = await live(provider, frames, 'failed', 0);
    const containingPrompt = sent.filter(message => JSON.stringify(message).includes(prompt));
    assert.deepEqual(containingPrompt.map(message => message.method ?? message.type), writes);
    assert.deepEqual(observed, provider === 'claude' ? [...promptWrite, unconfirmed] : []);
  }
});

const claudeResult = (changes = {}) => ({
  type: 'result', session_id: 'current-session', subtype: 'success', is_error: false,
  permission_denials: [], result: 'WORKRELAY_DONE', ...changes,
});

test('Claude keeps one SDK tool and returns both verdicts in the original control stream', async () => {
  const { argv, sent, observed } = await live('claude',
    [...claudeReady(), claudeTool('first'), claudeTool('second'), claudeResult()], 'completed', 2);
  assert.equal(argv[argv.indexOf('--mcp-config') + 1], '{"mcpServers":{"workrelay":{"type":"sdk","name":"workrelay"}}}');
  for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence', '--permission-prompts']) {
    assert.ok(argv.includes(flag), flag);
  }
  assert.equal(agent.liveTool('claude'), 'mcp__workrelay__verify');
  assert.deepEqual(sent.filter(row => row.type === 'user').map(row => row.message.content), [prompt]);
  const replies = sent.slice(-2).map(row => row.response.response.mcp_response);
  assert.deepEqual(replies.map(row => row.id), ['first', 'second']);
  assert.deepEqual(replies.map(row => row.result.content[0].text), [verdict, '{"status":"repair"}']);
  assert.deepEqual(observed, [
    ...promptWrite,
    { sessionId: 'current-session', stage: 'session' },
    { sessionId: 'current-session', stage: 'acknowledged' },
  ]);
});

test('Claude refuses extra tools and unauthorized, premature or duplicate verification requests', async () => {
  const prefix = claudeReady();
  for (const frames of [
    [...prefix, claudeTool('extra-args', { path: '/unapproved' })],
    [...prefix, claudeRequest('invalid-tool', 'tools/call', { name: 'other', arguments: {} })],
    [...prefix, { type: 'control_request', request_id: 'hook', request: { subtype: 'hook_callback' } }],
    [...prefix.slice(0, -1), claudeTool('premature')],
    claudeReady({ tools: [...prefix.at(-1).tools, 'Bash'] }),
    claudeReady({ permissionMode: 'bypassPermissions' }),
    claudeReady({ mcp_servers: [{ name: 'workrelay', status: 'connected', source: 'project' }] }),
  ]) {
    const { observed, sent } = await live('claude', frames, 'failed', 0);
    assert.equal(sent.filter(row => row.type === 'user').length, 1);
    assert.ok(observed.every(row => row.stage !== 'acknowledged'));
    assert.deepEqual(observed.at(-1), unconfirmed);
    if (frames.length === prefix.length) assert.deepEqual(observed, [...promptWrite, unconfirmed]);
  }
  await live('claude', [...prefix, claudeTool('once'), claudeTool('once')], 'failed', 1);
  await live('claude', [...prefix, claudeTool('once'), claudeTool('different', {}, 'toolu-once')], 'failed', 1);
  await live('claude', [...prefix, claudeTool('once'), claudeRequest('rpc', 'tools/list', undefined, 'once')], 'failed', 1);
});

test('Claude acknowledges only its bound session and refuses denied or approximate completion', async () => {
  const prefix = claudeReady();
  const wrong = await live('claude', [...prefix, claudeResult({ session_id: 'other' })], 'failed', 0);
  assert.deepEqual(wrong.observed, [...promptWrite, { sessionId: 'current-session', stage: 'session' }, unconfirmed]);
  const assistant = {
    type: 'assistant', session_id: 'current-session', message: { role: 'assistant', content: [] },
  };
  const right = await live('claude', [...prefix, assistant, assistant, claudeResult()], 'completed', 0);
  assert.deepEqual(right.observed, [...promptWrite,
    { sessionId: 'current-session', stage: 'session' }, { sessionId: 'current-session', stage: 'acknowledged' }]);
  await live('claude', [...prefix, claudeResult({ permission_denials: [{ tool_name: 'Edit' }] })], 'needs_input', 0);
  await live('claude', [...prefix, claudeResult({ result: 'WORKRELAY_NEEDS_INPUT' })], 'needs_input', 0);
  await live('claude', [...prefix, claudeResult({ result: 'quoted WORKRELAY_DONE' })], 'failed', 0);
});

test('duplicate and stale responses cannot repeat the prompt or authorize verification', async () => {
  const codex = codexReady();
  const claude = claudeReady();
  for (const [provider, frames, expected] of [
    ['codex', [...codex.slice(0, -1), codex[2], codexCall()], [
      { stage: 'session', sessionId: 'thread-1' }, ...promptWrite, unconfirmed,
    ]],
    ['codex', [...codex, codex.at(-1), codexCall()], [
      { stage: 'session', sessionId: 'thread-1' }, ...promptWrite,
      { stage: 'acknowledged', sessionId: 'thread-1', turnId: 'turn-1' },
    ]],
    ['claude', [...claude, claude[1], claudeTool('late')], [
      ...promptWrite, { stage: 'session', sessionId: 'current-session' }, unconfirmed,
    ]],
  ]) {
    const { observed, sent } = await live(provider, frames, 'failed', 0);
    assert.deepEqual(observed, expected);
    assert.equal(sent.filter(row => JSON.stringify(row).includes(prompt)).length, 1);
  }
});

test('interruption after the task write preserves the exit and leaves receipt unconfirmed', async () => {
  const exit = { code: null, signal: 'SIGTERM' };
  for (const [provider, beforeExit, evidence] of [
    ['codex', codexReady().slice(0, -1), [
      { stage: 'session', sessionId: 'thread-1' }, ...promptWrite,
    ]],
    ['claude', claudeReady(), [
      ...promptWrite, { stage: 'session', sessionId: 'current-session' },
    ]],
  ]) {
    const { observed, sent } = await live(provider, [...beforeExit, new agent.Interrupted()], 'unknown_delivery', 0, exit);
    assert.deepEqual(observed, [...evidence, { stage: 'exited', ...exit }, unconfirmed]);
    assert.equal(sent.filter(row => JSON.stringify(row).includes(prompt)).length, 1);
  }
});

test('live interruption after a bound receipt remains recoverable', async () => {
  const assistant = { type: 'assistant', session_id: 'current-session', message: { role: 'assistant', content: [] } };
  for (const [provider, frames] of [['codex', codexReady()], ['claude', [...claudeReady(), assistant]]]) {
    const { observed } = await live(provider, [...frames, new agent.Interrupted()], 'interrupted', 0);
    assert.equal(observed.filter(event => event.stage === 'acknowledged').length, 1);
    assert.equal(observed.some(event => event.stage === 'delivery_unconfirmed'), false);
  }
});

test('live interruption maps to the lifecycle result and unrelated process errors propagate', async () => {
  const converse = async () => { throw new agent.Interrupted(); };
  assert.equal(await agent.liveTurn('codex', { converse }, workspace, prompt, async () => verdict), 'interrupted');
  const error = Error('test supervisor failure');
  await assert.rejects(agent.liveTurn('claude', { async converse() { throw error; } }, workspace, prompt, async () => verdict),
    cause => cause === error);
});
