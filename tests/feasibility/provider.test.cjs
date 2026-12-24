'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { decide, observe, runProbe } = require('./provider-probe.cjs');

function executable(t, provider, responseDelay = 300, inheritedOutput = false) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-provider-fake-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fixture = path.join(root, 'worker.cjs');
  fs.writeFileSync(fixture, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const { randomUUID } = require('node:crypto');
    const args = process.argv.slice(2);
    if (args[0] === '--version') {
      console.log('probe-fixture 1.2.3');
      process.exit();
    }
    assert.ok(fs.statSync('.git').isDirectory());
    const token = fs.readFileSync(0, 'utf8').match(/WORKRELAY_PROBE_[a-f0-9]{32}/)?.[0];
    assert.ok(token);
    if (${inheritedOutput}) {
      const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 6000)'],
        { stdio: ['ignore', 'inherit', 'ignore'] });
      child.unref();
      process.exit(0);
    }
    const send = event => console.log(JSON.stringify(event));
    const codex = ${provider === 'codex'};
    if (codex) {
      for (const arg of ['--no-daemon', 'never', 'exec', '--ephemeral', 'read-only', '--json', 'hooks', 'mcp_servers={}',
          'shell_tool', 'unified_exec', '--no-subagents'])
        assert.ok(args.includes(arg), arg);
      send({ type: 'thread.started', thread_id: randomUUID() });
    } else {
      for (const arg of ['-p', '--safe-mode', '--tools', '', 'mcp__*', '--strict-mcp-config',
          '{"mcpServers":{}}', 'stream-json', '--verbose', '--no-session-persistence'])
        assert.ok(args.includes(arg), arg);
      const id = args[args.indexOf('--session-id') + 1];
      send({type:'system',subtype:'init',session_id:id,tools:[],mcp_servers:[]});
    }
    setTimeout(() => {
      if (codex) {
        send({type:'item.completed',item:{type:'agent_message',text:token}});
        send({type:'turn.completed'});
      } else {
        const id = args[args.indexOf('--session-id') + 1];
        send({type:'result',subtype:'success',is_error:false,session_id:id,result:token});
      }
    }, ${responseDelay});
  `);
  const bin = path.join(root, provider);
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  fs.writeFileSync(bin, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(fixture)} "$@"\n`, { mode: 0o700 });
  return bin;
}

for (const provider of ['codex', 'claude']) {
  test(`${provider} fixture survives supervisor loss at all three boundaries`, { timeout: 16_000 }, async t => {
    const result = await runProbe({ provider, binary: executable(t, provider), timeoutMs: 5000 });
    assert.equal(result.pass, true);
    assert.equal(result.version, '1.2.3');
    assert.deepEqual(result.cases.map(row => row.stateAtKill), ['idle', 'started', 'exited']);
    assert.equal(result.cases[0].decision, 'dispatch_once');
    assert.ok(['observe_existing', 'recover_result'].includes(result.cases[1].decision));
    assert.equal(result.cases[2].decision, 'recover_result');
    for (const row of result.cases) {
      assert.ok(row.supervisorKilled && row.summaryAbsent && row.recovered && row.receivedToken && row.attachedSession);
      assert.equal(row.workerStarts, 1);
      assert.equal(row.workerExit, 0);
      assert.ok(row.workerGroupExited);
      assert.ok(row.missingEvidenceStopped);
    }
  });
}

test('retained launch without a witness never authorizes a new provider', () => {
  const expected = { taskId: randomUUID(), launchId: randomUUID(), provider: 'codex' };
  assert.equal(decide(expected, null, true), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, state: 'idle', starts: 0 }, false), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, state: 'idle', starts: 1 }, true), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, state: 'reserved', starts: 0 }, true), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, state: 'started', starts: 1, pid: process.pid }, false), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, state: 'started', starts: 1 }, true), 'observe_existing');
  assert.equal(decide(expected, { ...expected, provider: 'claude', state: 'idle', starts: 0 }, true), 'stop_unconfirmed');
  assert.equal(decide(expected, { ...expected, launchId: randomUUID(), state: 'idle', starts: 0 }, true), 'stop_unconfirmed');
});

test('the receipt needs the exact token, authenticated session association and terminal success', () => {
  const id = randomUUID();
  let stream = observe('codex', 'token');
  stream.push(JSON.stringify({ type: 'thread.started', thread_id: id }));
  stream.push(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'different token' } }));
  stream.push(JSON.stringify({ type: 'turn.completed' }));
  assert.equal(stream.proof(0, null).receipt, false);
  stream = observe('claude', 'token', id);
  stream.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: id, tools: ['Bash'] }));
  stream.push(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: id, result: 'token' }));
  assert.equal(stream.proof(0, null).receipt, false);
  stream = observe('claude', 'token', id);
  stream.push(JSON.stringify({ type: 'system', subtype: 'init', session_id: id, tools: [] }));
  stream.push(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: randomUUID(), result: 'token' }));
  assert.equal(stream.proof(0, null).receipt, false);
});

test('a worker exceeding the deadline cannot yield a recovered result', { timeout: 4000 }, async t => {
  const binary = executable(t, 'codex', 10_000);
  await assert.rejects(runProbe({ provider: 'codex', binary, timeoutMs: 1000 }), /provider_probe_timeout/);
});

test('the deadline still applies after the worker exits with inherited stdout open', { timeout: 4000 }, async t => {
  const binary = executable(t, 'codex', 0, true);
  await assert.rejects(runProbe({ provider: 'codex', binary, timeoutMs: 1000 }), /provider_probe_timeout/);
});
