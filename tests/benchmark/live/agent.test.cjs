'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { session } = require('../long/agent.cjs');

// This provider probes the protocol over stdin and stdout without a model or network.
function fakeProvider() {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const { createInterface } = require('node:readline');
  fs.writeFileSync('provider.pid', String(process.pid));
  const push = value => process.stdout.write(JSON.stringify(value) + '\n');
  const reply = (id, result = {}) => push({ id, result });
  const notify = (method, params) => push({ method, params });
  const finish = () => {
    notify('thread/tokenUsage/updated', { threadId: 'thread', turnId: 'turn',
      tokenUsage: { total: { totalTokens: 100, inputTokens: 80, cachedInputTokens: 20, outputTokens: 20 } } });
    notify('item/completed', { threadId: 'thread', turnId: 'turn', item: { type: 'agentMessage', text: 'done' } });
    notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
  };
  const verify = (id, overrides = {}) => push({ id, method: 'item/tool/call', params: {
    threadId: 'thread', turnId: 'turn', callId: 'call', namespace: null, tool: 'workrelay_verify',
    arguments: {}, ...overrides,
  } });
  let configured;
  let scenario;
  createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params, result, error } = JSON.parse(line);
    if (method === 'initialize') {
      if (params.capabilities) assert.deepEqual(params.capabilities, { experimentalApi: true });
      configured = Boolean(params.capabilities);
      reply(id);
    } else if (method === 'thread/start') {
      if (configured) {
        assert.equal(params.dynamicTools.length, 1);
        assert.equal(params.dynamicTools[0].name, 'workrelay_verify');
        assert.deepEqual(params.dynamicTools[0].inputSchema, {
          type: 'object', properties: {}, additionalProperties: false,
        });
      } else {
        assert.equal(params.dynamicTools, undefined);
      }
      reply(id, { model: params.model, thread: { id: 'thread' } });
    } else if (method === 'turn/start') {
      scenario = params.input[0].text;
      if (scenario === 'ordinary') {
        assert.equal(configured, false);
        reply(id, { turn: { id: 'turn' } });
        verify('disabled');
      } else if (scenario === 'early') {
        verify('valid');
        reply(id, { turn: { id: 'turn' } });
      } else {
        reply(id, { turn: { id: 'turn' } });
        notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
        verify('wrong-thread', { threadId: 'other' });
        verify('wrong-turn', { turnId: 'stale' });
        verify('wrong-tool', { tool: 'other' });
        verify('wrong-namespace', { namespace: 'other' });
        verify('wrong-type', { arguments: [] });
        verify('unexpected-args', { arguments: { command: 'untrusted' } });
        verify('missing-call', { callId: '' });
        verify('valid');
        verify(scenario === 'replayed-id' ? 'valid' : 'duplicate');
        if (scenario === 'premature') finish();
      }
    } else if (id === 'valid') {
      assert.deepEqual(result, { success: true, contentItems: [{ type: 'inputText', text: 'independent failure' }] });
      finish();
    } else if (id === 'disabled') {
      assert.equal(error.code, -32601);
      finish();
    } else if (id != null) {
      assert.equal(error.code, -32602);
    }
  });
}

async function withProvider(run) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-benchmark-client-'));
  const fake = path.join(cwd, 'codex');
  const original = process.env.PATH;
  fs.writeFileSync(fake, `#!/usr/bin/env node\n(${fakeProvider.toString()})();\n`, { mode: 0o755 });
  try {
    process.env.PATH = `${cwd}${path.delimiter}${original}`;
    await run(cwd);
    const pid = Number(fs.readFileSync(path.join(cwd, 'provider.pid'), 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally {
    process.env.PATH = original;
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

test('delivers one independent result to the active turn and keeps usage measurements', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd, { liveVerification: true });
    let checks = 0;
    try {
      const result = await client.turn('live', undefined, false, async (...args) => {
        assert.deepEqual(args, []);
        checks++;
        await new Promise(resolve => setTimeout(resolve, 20));
        return 'independent failure';
      });
      assert.equal(checks, 1);
      assert.deepEqual(result, { status: 'completed', sent: false, message: 'done', commands: 0,
        responses: 1, usage: { inputTokens: 80, cachedInputTokens: 20, outputTokens: 20 } });
    } finally {
      await client.close();
    }
  });
});

test('handles a tool request that arrives before the turn ID response', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd, { liveVerification: true });
    try {
      const result = await client.turn('early', undefined, false, async () => 'independent failure');
      assert.equal(result.status, 'completed');
    } finally {
      await client.close();
    }
  });
});

test('callback failure aborts the turn and close reaps the process', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd, { liveVerification: true });
    try {
      await assert.rejects(client.turn('live', undefined, false, async () => {
        throw new Error('validator unavailable');
      }), /validator unavailable/);
    } finally {
      await client.close();
    }
  });
});

test('rejects model completion while independent verification is still running', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd, { liveVerification: true });
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    try {
      await assert.rejects(client.turn('premature', undefined, false, () => pending), /verification was pending/);
    } finally {
      release('independent failure');
      await client.close();
    }
  });
});

test('replaying a request ID aborts the turn before returning a second result', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd, { liveVerification: true });
    let checks = 0;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    try {
      await assert.rejects(client.turn('replayed-id', undefined, false, () => {
        checks++;
        return pending;
      }), /reused a verification request ID/);
      assert.equal(checks, 1);
    } finally {
      release('independent failure');
      await client.close();
    }
  });
});

test('ordinary benchmark sessions keep app-server integration disabled', { timeout: 5000 }, async () => {
  await withProvider(async cwd => {
    const client = await session(cwd);
    try {
      const result = await client.turn('ordinary');
      assert.equal(result.status, 'completed');
    } finally {
      await client.close();
    }
  });
});
