'use strict';

const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const model = 'gpt-6.2-sol';
const verificationTool = {
  type: 'function',
  name: 'workrelay_verify',
  description: 'Run the independent WorkRelay checks on the current candidate and return their feedback. Call once with no arguments.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
const turnMessages = new Set(['item/tool/call', 'turn/completed', 'thread/tokenUsage/updated',
  'item/started', 'item/completed']);

function emptyObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);
}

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
async function session(cwd, { liveVerification = false, trace } = {}) {
  const flags = ['hooks', 'apps', 'plugins', 'multi_agent', 'multi_agent_v2', 'memories']
    .flatMap(name => ['--disable', name]);
  const proc = spawn('codex', ['app-server', '--stdio', ...flags, '-c', 'project_doc_max_bytes=0',
    '-c', 'mcp_servers={}', '-c', 'web_search="disabled"', '-c', 'approval_policy="never"'],
  { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let seq = 0;
  let current;
  let total;
  let threadId;
  let failure;
  let closing;
  let lastAction;
  const exited = new Promise(resolve => {
    proc.once('exit', resolve);
    proc.once('error', resolve);
  });
  const send = message => {
    if (!failure && !proc.stdin.destroyed && !proc.stdin.writableEnded) {
      proc.stdin.write(JSON.stringify(message) + '\n');
    }
  };
  function request(method, params) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      send({ method, params, id });
    });
  }
  function failed(error) {
    failure ??= error;
    for (const item of pending.values()) item.reject(error);
    pending.clear();
    if (current) {
      clearTimeout(current.timer);
      current.reject(error);
      current = null;
    }
  }
  const toolRequests = new Set();
  function rejectTool(id) {
    send({ id, error: { code: -32602, message: 'Verification request does not match the active turn.' } });
  }
  async function handleTool(id, params) {
    const t = current;
    if (!t?.verify || params?.threadId !== threadId || typeof params?.turnId !== 'string' ||
        !params.turnId || typeof params.callId !== 'string' || !params.callId ||
        params.namespace !== null || params.tool !== verificationTool.name ||
        !emptyObject(params.arguments)) {
      rejectTool(id);
      return;
    }
    if (toolRequests.has(id)) {
      failed(new Error('Codex reused a verification request ID'));
      return;
    }
    toolRequests.add(id);
    if (t.id !== params.turnId || t.verificationRequested) {
      rejectTool(id);
      return;
    }
    t.verificationRequested = true;
    t.verificationPending = true;
    trace?.('liveVerifyRequested', { action: t.action });
    const text = await t.verify();
    if (typeof text !== 'string' || !text.length) throw new Error('Missing independent verification feedback');
    if (current === t) {
      send({ id, result: { success: true, contentItems: [{ type: 'inputText', text }] } });
      if (trace) {
        const { action } = JSON.parse(text);
        trace(action === 'repair' ? 'failureFeedbackSent' : 'passFeedbackSent', { kind: 'snapshot', action: t.action });
      }
      t.verificationPending = false;
    }
  }
  function acceptTurnId(t, id) {
    if (current !== t) return;
    if (typeof id !== 'string' || !id) {
      failed(new Error('Codex did not identify the active turn'));
      return;
    }
    t.id = id;
    for (const message of t.earlyMessages) handleMessage(message);
    t.earlyMessages.length = 0;
  }
  proc.on('error', failed);
  proc.stdin.on('error', failed);
  proc.on('exit', () => failed(new Error('Codex server closed')));
  const lines = createInterface({ input: proc.stdout });
  lines.on('error', failed);
  lines.on('close', () => failed(new Error('Codex output closed')));
  lines.on('line', line => {
    try {
      handleMessage(JSON.parse(line));
    } catch (error) {
      failed(error);
    }
  });
  function handleMessage({ method, id, result, params, error }) {
    if (failure) return;
    // Accept the turn ID from the request response before dispatching earlier events.
    if (liveVerification && current && !current.id && turnMessages.has(method)) {
      current.earlyMessages.push({ method, id, params });
      return;
    }
    if (id != null && method) {
      if (liveVerification && method === 'item/tool/call' && (typeof id === 'string' || Number.isSafeInteger(id))) {
        handleTool(id, params).catch(failed);
      } else {
        send({ id, error: { code: -32601, message: 'No interactive approvals or integrations.' } });
      }
    } else if (pending.has(id)) {
      const waiter = pending.get(id);
      pending.delete(id);
      if (error) waiter.reject(new Error(error.message));
      else waiter.resolve(result);
    } else if (current) {
      const t = current;
      if (liveVerification) {
        if (params?.threadId != null && params.threadId !== threadId) return;
        if (params?.turnId != null && params.turnId !== t.id) return;
      }
      if (method === 'thread/tokenUsage/updated') {
        if (params.tokenUsage.total.totalTokens > (total?.totalTokens ?? 0)) t.responses++;
        total = params.tokenUsage.total;
        t.measured = true;
      }
      if (method === 'item/started' && params.item.type === 'commandExecution') {
        t.commands++;
        trace?.('commandStarted', { action: t.action });
      }
      if (method === 'item/completed' && params.item.type === 'agentMessage') t.message = params.item.text;
      if (method === 'item/started' && params.item.type === 'commandExecution' &&
          t.interrupt && !t.sent && params.item.command.includes('readiness.cjs')) {
        t.sent = true;
        t.timer = setTimeout(() => {
          if (current === t) request('turn/interrupt', { threadId: params.threadId, turnId: params.turnId })
            .catch(failed);
        }, 500);
      }
      if (method === 'turn/completed') {
        if (liveVerification && (!t.id || params.turn?.id !== t.id)) return;
        if (t.verificationPending) {
          failed(new Error('Codex turn completed while independent verification was pending'));
          return;
        }
        trace?.('turnCompleted', { action: t.action, status: params.turn.status });
        const outcome = { status: params.turn.status, sent: Boolean(t.sent), message: t.message,
          commands: t.commands, responses: t.responses, usage: t.measured ? delta(t.before, total) : null };
        clearTimeout(t.timer);
        current = null;
        t.resolve(outcome);
      }
    }
  }
  function close() {
    closing ??= (async () => {
      failed(new Error('Codex session closed'));
      proc.stdin.end();
      const stop = setTimeout(() => proc.kill('SIGTERM'), 2000);
      const kill = setTimeout(() => proc.kill('SIGKILL'), 4000);
      try {
        await exited;
        trace?.('providerClosed', { action: lastAction });
      } finally {
        clearTimeout(stop);
        clearTimeout(kill);
        proc.stdout.destroy();
      }
    })();
    return closing;
  }
  try {
    await request('initialize', { clientInfo: { name: 'workrelay_benchmark', title: 'Benchmark', version: '1' },
      ...(liveVerification && { capabilities: { experimentalApi: true } }) });
    send({ method: 'initialized' });
    const init = await request('thread/start', { cwd, model, ephemeral: true, approvalPolicy: 'never',
      sandbox: 'workspace-write', config: { project_doc_max_bytes: 0 },
      ...(liveVerification && { dynamicTools: [verificationTool] }) });
    assert.equal(init.model, model);
    threadId = init.thread.id;
    async function turn(text, outputSchema, interrupt = false, verify, action) {
      if (failure) throw failure;
      assert.ok(!current);
      assert.ok(verify === undefined || (liveVerification && typeof verify === 'function'));
      const result = new Promise((resolve, reject) => {
        current = { resolve, reject, before: total, interrupt, commands: 0, responses: 0, verify, action,
          earlyMessages: [] };
      });
      const t = current;
      lastAction = action;
      trace?.('turnStarted', { action });
      const start = request('turn/start', { threadId, effort: 'low', model, approvalPolicy: 'never',
        sandboxPolicy: { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false,
          excludeTmpdirEnvVar: true, excludeSlashTmp: true },
        input: [{ type: 'text', text }], outputSchema }).then(response => {
        if (liveVerification) acceptTurnId(t, response?.turn?.id);
      }).catch(error => {
        failed(error);
        throw error;
      });
      if (action === 'auto-repair') trace?.('failureFeedbackSent', { kind: 'repair-turn', action });
      const [, outcome] = await Promise.all([start, result]);
      return outcome;
    }
    return { threadId, turn, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { session, delta };
