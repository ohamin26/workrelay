'use strict';

// Synthetic provider for the built CLI. It edits only the disposable checkout
// and speaks the same restricted stdio protocol as the selected CLI.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const readline = require('node:readline');

const [provider, ...args] = process.argv.slice(2);
const mode = process.env.WORKRELAY_FIXTURE_MODE;
const trace = process.env.WORKRELAY_FIXTURE_TRACE;
const workspace = process.cwd();

if (args.length === 1 && args[0] === '--version') {
  console.log(provider === 'codex' ? 'codex-cli 0.179.0' : '2.1.357 (Claude Code)');
} else {
  const stream = readline.createInterface({ input: process.stdin, terminal: false });
  const messages = stream[Symbol.asyncIterator]();
  async function receive() {
    const next = await messages.next();
    assert.equal(next.done, false, 'supervisor closed stdin before a protocol reply');
    return JSON.parse(next.value);
  }

  function send(frame) {
    process.stdout.write(JSON.stringify(frame) + '\n');
  }

  async function rpc(method, result = {}) {
    const request = await receive();
    assert.equal(request.method, method);
    send({ id: request.id, result });
    return request.params;
  }

  function checkPrompt(text, tool) {
    const packet = JSON.parse(text.trimEnd().split('\n').at(-1));
    assert.equal(packet.stage, 'work');
    assert.equal(packet.request, 'Verify an isolated report.\n');
    assert.deepEqual(packet.notes.decisions, ['Keep the approved baseline']);
    assert.deepEqual(packet.criteria.map(row => row.id), ['profile-1', 'report', 'scope']);
    assert.ok(text.includes('call ' + tool + ' once'));
  }

  async function codexCheck() {
    assert.ok(args.includes('app-server') && args.includes('--stdio'));
    await rpc('initialize');
    assert.deepEqual(await receive(), { method: 'initialized' });
    await rpc('config/read', { config: {} });
    const sandbox = { type: 'workspaceWrite', writableRoots: [workspace], networkAccess: false,
      excludeTmpdirEnvVar: true, excludeSlashTmp: true };
    const thread = await rpc('thread/start', {
      thread: { id: 'fixture-thread', cwd: workspace, ephemeral: true }, sandbox,
      approvalPolicy: 'never', modelProvider: 'openai', runtimeWorkspaceRoots: [workspace],
    });
    assert.deepEqual(thread.dynamicTools.map(tool => tool.name), ['workrelay_verify']);
    const turn = await rpc('turn/start', { turn: { id: 'fixture-turn' } });
    assert.deepEqual(turn.sandboxPolicy, sandbox);
    assert.equal(turn.approvalPolicy, 'never');
    checkPrompt(turn.input[0].text, 'workrelay_verify');
    send({ id: 'fixture-tool', method: 'item/tool/call',
      params: { threadId: 'fixture-thread', turnId: 'fixture-turn', callId: 'fixture-call',
        tool: 'workrelay_verify', namespace: null, arguments: {} } });
    const reply = await receive();
    assert.equal(reply.id, 'fixture-tool');
    return JSON.parse(reply.result.contentItems[0].text);
  }

  async function claudeRequest(id, method, params) {
    send({
      type: 'control_request', request_id: id,
      request: { subtype: 'mcp_message', server_name: 'workrelay',
        message: { jsonrpc: '2.0', id, method, params } },
    });
    const reply = await receive();
    assert.equal(reply.type, 'control_response');
    assert.equal(reply.response.request_id, id);
    assert.equal(reply.response.subtype, 'success');
    assert.equal(reply.response.response.mcp_response.id, id);
    return reply.response.response.mcp_response.result;
  }

  async function claudeCheck() {
    assert.ok(args.includes('--restricted') && args.includes('--strict-mcp-config'));
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
    const init = await receive();
    assert.deepEqual(init.request.sdkMcpServers, ['workrelay']);
    await claudeRequest('mcp-init', 'initialize', { protocolVersion: '2025-11-25' });
    send({ type: 'control_response', response: { subtype: 'success', request_id: init.request_id } });
    const request = await receive();
    assert.equal(request.type, 'user');
    checkPrompt(request.message.content, 'mcp__workrelay__verify');
    const tools = await claudeRequest('mcp-list', 'tools/list', {});
    assert.deepEqual(tools.tools.map(tool => tool.name), ['verify']);
    send({
      type: 'system', subtype: 'init', cwd: workspace, session_id: 'fixture-session', permissionMode: 'dontAsk',
      tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'mcp__workrelay__verify'],
      mcp_servers: [{ name: 'workrelay', status: 'connected', source: 'sdk' }],
    });
    send({ type: 'assistant', session_id: 'fixture-session',
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu-fixture', name: 'mcp__workrelay__verify' }] } });
    const reply = await claudeRequest('fixture-tool', 'tools/call', { name: 'verify', arguments: {} });
    return JSON.parse(reply.content[0].text);
  }

  async function run() {
    assert.equal(workspace, process.env.WORKRELAY_FIXTURE_WORK);
    assert.ok(['codex', 'claude'].includes(provider));
    fs.writeFileSync(process.env.WORKRELAY_FIXTURE_PROVIDER_PID, String(process.pid) + '\n');
    fs.appendFileSync(trace, 'agent start\n');
    const approved = fs.readFileSync('report.md');
    if (mode === 'repair') fs.writeFileSync('report.md', 'stale\n');
    const feedback = await (provider === 'codex' ? codexCheck() : claudeCheck());
    if (mode === 'repair') {
      assert.equal(feedback.action, 'repair');
      assert.deepEqual(feedback.failures.map(failure => failure.id), ['report']);
      assert.equal(feedback.regression.classification, 'detected_regression');
      assert.match(feedback.recheck, /full reverification without creating a commit/);
      fs.writeFileSync('report.md', approved);
      fs.appendFileSync(trace, 'in-turn repair\n');
    } else {
      assert.deepEqual(feedback, { action: 'provisional' });
      fs.appendFileSync(trace, 'provisional pass\n');
    }
    const marker = mode === 'help' ? 'WORKRELAY_NEEDS_INPUT' : 'WORKRELAY_DONE';
    if (provider === 'codex') {
      send({ method: 'item/completed', params: {
        threadId: 'fixture-thread', turnId: 'fixture-turn', item: { type: 'agentMessage', text: marker },
      } });
      send({ method: 'turn/completed', params: {
        threadId: 'fixture-thread', turn: { id: 'fixture-turn', status: 'completed' },
      } });
    } else {
      send({ type: 'result', session_id: 'fixture-session', subtype: 'success', is_error: false,
        permission_denials: [], result: marker });
    }
  }

  run().catch(error => {
    fs.appendFileSync(trace + '.error', error.stack + '\n');
    process.exitCode = 1;
  }).finally(() => {
    stream.close();
    process.stdin.destroy();
  });
}
