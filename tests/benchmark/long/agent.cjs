'use strict';

const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const model = 'gpt-6.2-sol';

function delta(before, after) {
  if (!after) return null;
  const result = {};
  for (const key of ['inputTokens', 'cachedInputTokens', 'outputTokens']) {
    const count = after[key] - (before?.[key] ?? 0);
    assert.ok(Number.isSafeInteger(count) && count >= 0);
    result[key] = count;
  }
  assert.ok(result.cachedInputTokens <= result.inputTokens);
  return result;
}

// Keep an ephemeral conversation alive across stages, then interrupt an actual running turn.
async function session(cwd) {
  const flags = ['hooks', 'apps', 'plugins', 'multi_agent', 'multi_agent_v2', 'memories']
    .flatMap(name => ['--disable', name]);
  const proc = spawn('codex', ['app-server', '--stdio', ...flags, '-c', 'project_doc_max_bytes=0',
    '-c', 'mcp_servers={}', '-c', 'web_search="disabled"', '-c', 'approval_policy="never"'],
  { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let seq = 0;
  let current;
  let total;
  const send = message => proc.stdin.write(JSON.stringify(message) + '\n');
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ method, params, id });
    });
  }
  function failed(error) {
    for (const item of pending.values()) item.reject(error);
    pending.clear();
    current?.reject(error);
  }
  proc.on('error', failed);
  proc.stdin.on('error', failed);
  proc.on('exit', () => failed(new Error('Codex server closed')));
  createInterface({ input: proc.stdout }).on('line', line => {
    const { method, id, result, params, error } = JSON.parse(line);
    if (id != null && method) {
      send({ id, error: { code: -32601, message: 'No interactive approvals or integrations.' } });
    } else if (pending.has(id)) {
      const waiter = pending.get(id);
      pending.delete(id);
      if (error) waiter.reject(new Error(error.message));
      else waiter.resolve(result);
    } else if (current) {
      const t = current;
      if (method === 'thread/tokenUsage/updated') {
        if (params.tokenUsage.total.totalTokens > (total?.totalTokens ?? 0)) t.responses++;
        total = params.tokenUsage.total;
        t.measured = true;
      }
      if (method === 'item/started' && params.item.type === 'commandExecution') t.commands++;
      if (method === 'item/completed' && params.item.type === 'agentMessage') t.message = params.item.text;
      if (method === 'item/started' && params.item.type === 'commandExecution' &&
          t.interrupt && !t.sent && params.item.command.includes('readiness.cjs')) {
        t.sent = true;
        t.timer = setTimeout(() => {
          if (current === t) request('turn/interrupt', { threadId: params.threadId, turnId: params.turnId })
            .catch(t.reject);
        }, 500);
      }
      if (method === 'turn/completed') {
        clearTimeout(t.timer);
        current = null;
        t.resolve({ status: params.turn.status, sent: Boolean(t.sent), message: t.message,
          commands: t.commands, responses: t.responses, usage: t.measured ? delta(t.before, total) : null });
      }
    }
  });
  async function close() {
    if (proc.exitCode !== null || proc.signalCode) return;
    const closed = once(proc, 'close');
    proc.stdin.end();
    const timer = setTimeout(() => proc.kill('SIGTERM'), 2000);
    await closed;
    clearTimeout(timer);
  }
  try {
    await request('initialize', { clientInfo: { name: 'workrelay_benchmark', title: 'Benchmark', version: '1' } });
    send({ method: 'initialized' });
    const init = await request('thread/start', { cwd, model, ephemeral: true, approvalPolicy: 'never',
      sandbox: 'workspace-write', config: { project_doc_max_bytes: 0 } });
    assert.equal(init.model, model);
    const threadId = init.thread.id;
    async function turn(text, outputSchema, interrupt = false) {
      assert.ok(!current);
      const result = new Promise((resolve, reject) => {
        current = { resolve, reject, before: total, interrupt, commands: 0, responses: 0 };
      });
      request('turn/start', { threadId, effort: 'low', model, approvalPolicy: 'never',
        sandboxPolicy: { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false,
          excludeTmpdirEnvVar: true, excludeSlashTmp: true },
        input: [{ type: 'text', text }], outputSchema }).catch(current.reject);
      return result;
    }
    return { threadId, turn, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { session, delta };
