'use strict';

// Exercise a genuine in-turn pass, then request operator input instead of
// completing the work. The supervisor must not expose a final verify run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const readline = require('node:readline');
const [trace, provider, scenario, ...args] = process.argv.slice(2);
const input = readline.createInterface({ input: process.stdin, terminal: false });
const messages = input[Symbol.asyncIterator]();
const send = value => process.stdout.write(JSON.stringify(value) + '\n');

async function receive() {
  const next = await messages.next();
  assert.equal(next.done, false);
  return JSON.parse(next.value);
}

async function answer(method, result = {}) {
  const message = await receive();
  assert.equal(message.method, method);
  send({ id: message.id, result });
  return message.params;
}

function event(stage) {
  fs.appendFileSync(trace, JSON.stringify({ stage }) + '\n');
}

async function codex() {
  assert.ok(args.includes('app-server') && args.includes('--stdio'));
  const cwd = process.cwd();
  await answer('initialize');
  assert.deepEqual(await receive(), { method: 'initialized' });
  await answer('config/read', { config: {} });
  const sandbox = { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false,
    excludeTmpdirEnvVar: true, excludeSlashTmp: true };
  const thread = await answer('thread/start', { thread: { id: 'qualified-thread',
    cwd: scenario === 'wrong-path' ? cwd + '-other' : cwd, ephemeral: true }, sandbox,
    approvalPolicy: 'never', modelProvider: 'openai', runtimeWorkspaceRoots: [cwd] });
  assert.deepEqual(thread.dynamicTools.map(tool => tool.name), ['workrelay_verify']);
  if (scenario === 'wrong-path') {
    for await (const line of messages) if (JSON.parse(line).method === 'turn/start') event('prompt');
    return;
  }
  if (scenario === 'disconnect' || scenario === 'signal') {
    assert.equal((await receive()).method, 'turn/start');
    event('prompt');
    if (scenario === 'signal') process.kill(process.pid, 'SIGTERM');
    return;
  }
  await answer('turn/start', { turn: { id: 'qualified-turn' } });
  send({ id: 'qualified-tool', method: 'item/tool/call',
    params: { threadId: 'qualified-thread', turnId: 'qualified-turn', callId: 'qualified-tool',
      tool: 'workrelay_verify', namespace: null, arguments: {} } });
  const reply = await receive();
  assert.equal(reply.id, 'qualified-tool');
  provisional(reply.result.contentItems[0].text);
  send({ method: 'item/completed', params: { threadId: 'qualified-thread', turnId: 'qualified-turn',
    item: { type: 'agentMessage', text: 'WORKRELAY_NEEDS_INPUT' } } });
  send({ method: 'turn/completed', params: { threadId: 'qualified-thread',
    turn: { id: 'qualified-turn', status: 'completed' } } });
}
function provisional(text) {
  assert.deepEqual(JSON.parse(text), { action: 'provisional' });
  event('provisional');
}

async function request(id, method, params) {
  send({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: 'workrelay',
    message: { jsonrpc: '2.0', id, method, params } } });
  const reply = await receive();
  assert.equal(reply.type, 'control_response');
  assert.equal(reply.response.request_id, id);
  assert.equal(reply.response.subtype, 'success');
  return reply.response.response.mcp_response.result;
}

async function claude() {
  assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
  const initialize = await receive();
  assert.deepEqual(initialize.request.sdkMcpServers, ['workrelay']);
  await request('init', 'initialize', { protocolVersion: '2025-11-25' });
  send({ type: 'control_response', response: { subtype: 'success', request_id: initialize.request_id } });
  assert.equal((await receive()).type, 'user');
  if (scenario !== 'provisional') event('prompt');
  if (scenario === 'signal') process.kill(process.pid, 'SIGTERM');
  if (scenario === 'disconnect') return;
  const tools = await request('list', 'tools/list', {});
  assert.deepEqual(tools.tools.map(tool => tool.name), ['verify']);
  send({ type: 'system', subtype: 'init', cwd: scenario === 'wrong-path' ? process.cwd() + '-other' : process.cwd(),
    session_id: 'qualified-session', permissionMode: 'dontAsk',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'mcp__workrelay__verify'],
    mcp_servers: [{ name: 'workrelay', status: 'connected', source: 'sdk' }] });
  if (scenario === 'wrong-path') return;
  send({ type: 'assistant', session_id: 'qualified-session', message: { role: 'assistant', content: [
    { type: 'tool_use', id: 'qualified-tool', name: 'mcp__workrelay__verify' },
  ] } });
  const reply = await request('qualified-tool', 'tools/call', { name: 'verify', arguments: {} });
  provisional(reply.content[0].text);
  send({ type: 'result', session_id: 'qualified-session', subtype: 'success', is_error: false,
    permission_denials: [], result: 'WORKRELAY_NEEDS_INPUT' });
}

if (scenario !== 'provisional') event('start');
(provider === 'codex' ? codex() : claude()).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => {
  input.close();
  process.stdin.destroy();
});
