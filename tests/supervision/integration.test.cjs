'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { fixture, goodReport, ids, evidence, diagnostic } = require('./integration-fixture.cjs');

function state(result, code, expected) {
  assert.equal(result.status ?? result.code, code, result.stderr);
  if (code === 0) assert.equal(result.stderr, '');
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.state, expected);
  assert.equal(Object.hasOwn(parsed, 'notice'), false);
  return parsed;
}

function assertRecheck(f, expectedStages, provider) {
  const operations = f.observe();
  assert.deepEqual(operations.map(row => row.stage), expectedStages);
  assert.ok(operations.filter(row => row.provider).every(row => row.provider === provider));
  const checks = operations.filter(row => row.stage === 'verify');
  assert.equal(checks.length, 2);
  assert.deepEqual(checks.map(row => row.ids), [ids, ids]);
  assert.equal(new Set(checks.map(row => row.run)).size, 2);
  assert.equal(new Set(checks.map(row => row.planSha256)).size, 1);
  assert.equal(checks[1].revision, f.head);
  const result = f.verifications();
  assert.equal(result.length, 2);
  assert.deepEqual(result.find(row => row.state === 'blocked').checks.map(row => row.status), ['pass', 'fail', 'pass']);
  assert.deepEqual(result.find(row => row.state === 'completed').checks.map(row => row.status), ['pass', 'pass', 'pass']);
  assert.equal(f.record('checkpoint.json').notes.lastRun, checks[1].run);
  assert.equal(f.record('repair@1.json').failures[0].evidence, evidence);
  assert.equal(f.git('rev-parse', 'HEAD').trim(), f.head);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(fs.readFileSync(path.join(f.workspace, 'report.md'), 'utf8'), goodReport);
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' recovers an interrupted child and retains the full independent recheck', t => {
    const f = fixture(t, 'recover');
    assert.deepEqual(f.status(), { state: 'idle' });
    const result = state(f.cli(...f.argv('run', provider)), 0, 'verified');
    assert.equal(result.provider, provider);
    assert.equal(result.liveVerification, false);
    assert.equal(result.restarts, 1);
    assert.equal(result.repairs, 1);
    assert.equal(result.reverifiedCommit, f.head);
    assertRecheck(f, ['work', 'recover', 'verify', 'repair', 'verify'], provider);
  });

  test(provider + ' takes exactly two restarts across initial execution and explicit resume', t => {
    const f = fixture(t, 'restart-limit');
    const stopped = f.cli(...f.argv('run', provider));
    const decision = state(stopped, 1, 'needs_input');
    assert.equal(decision.reason, 'restart_limit');
    assert.equal(decision.restarts, 2);
    assert.equal(JSON.parse(stopped.stderr).reason, 'restart_limit');
    const trace = f.observe();
    assert.deepEqual(trace.map(row => row.stage), ['work', 'recover', 'recover']);
    assert.ok(trace.every(row => row.provider === provider));
    assert.deepEqual(f.verifications(), []);
    const other = provider === 'codex' ? 'claude' : 'codex';
    const switched = f.cli(...f.argv('resume', other));
    assert.equal(switched.status, 64);
    assert.equal(switched.stdout, '');
    const replay = f.cli(...f.argv('resume', provider));
    assert.deepEqual(state(replay, 1, 'needs_input'), decision);
    assert.equal(replay.stderr, '');
    assert.deepEqual(f.observe(), trace);
  });

  test(provider + ' verify-first runs one repair and rechecks all criterion IDs', t => {
    const f = fixture(t, 'verify-first');
    const result = state(f.cli(...f.argv('run', provider, ['--verify-first'])), 0, 'verified');
    assert.equal(result.restarts, 0);
    assert.equal(result.repairs, 1);
    assert.equal(result.liveVerification, false);
    assertRecheck(f, ['verify', 'repair', 'verify'], provider);
  });
}

test('timeout and cancellation leave no provider process or verification record', async t => {
  await t.test('timeout stops Codex and keeps the decision queryable', t => {
    const f = fixture(t, 'hang');
    const expired = f.cli(...f.argv('run', 'codex', [], 1));
    assert.equal(state(expired, 1, 'needs_input').reason, 'timeout');
    assert.equal(JSON.parse(expired.stderr).reason, 'timeout');
    assert.equal(f.status().notice.reason, 'timeout');
    const worker = f.observe().find(row => row.stage === 'work');
    assert.ok(worker);
    assert.throws(() => process.kill(worker.pid, 0), { code: 'ESRCH' });
    assert.deepEqual(f.verifications(), []);
  });
  await t.test('SIGTERM stops the supervised Claude process group', async t => {
    const f = fixture(t, 'hang');
    const processControl = f.fork(f.argv('run', 'claude'));
    const worker = await f.launched();
    assert.equal(processControl.child.kill('SIGTERM'), true);
    const stopped = await processControl.done;
    assert.equal(stopped.signal, null);
    assert.equal(state(stopped, 1, 'cancelled').reason, 'cancelled');
    assert.equal(stopped.stderr, '');
    assert.equal(f.status().state, 'cancelled');
    assert.throws(() => process.kill(worker.pid, 0), { code: 'ESRCH' });
    assert.deepEqual(f.verifications(), []);
  });
});

test('status revalidates concurrent publication without accepting unstable or invalid records', async t => {
  const f = fixture(t, 'normal');
  state(f.cli(...f.argv('run', 'codex')), 0, 'verified');
  const expected = f.status();
  const transient = ['rename', 'after-open', 'during-read', 'link'];
  for (const mode of [...transient, 'continuous', 'invalid']) await t.test(mode, () => {
    const result = spawnSync(process.execPath, [
      '--require', path.join(__dirname, 'status-publication.cjs'), f.candidate,
      'supervise', 'status', '--intake', f.intake,
    ], { encoding: 'utf8', timeout: 5000, env: { PUBLICATION: mode } });
    assert.ifError(result.error);
    const valid = transient.includes(mode);
    assert.equal(result.status, valid ? 0 : 64, mode + ': ' + result.stderr);
    assert.equal(result.stderr, valid ? '' : diagnostic);
    if (valid) assert.deepEqual(JSON.parse(result.stdout), expected);
    else assert.equal(result.stdout, '');
  });
  assert.deepEqual(f.observe().map(row => row.stage), ['work', 'verify']);
});

test('background Claude launch returns while its private state is still queryable', async t => {
  const f = fixture(t, 'normal');
  const launched = state(f.cli(...f.argv('run', 'claude', ['--background'])), 0, 'launched');
  assert.equal(launched.liveVerification, false);
  assert.ok(Number.isSafeInteger(launched.pid) && launched.pid > 1 && launched.pid !== process.pid);
  let completed = false;
  try {
    for (let i = 0; i < 100; i++) {
      const status = f.status();
      if (status.state === 'verified') {
        assert.equal(status.provider, 'claude');
        assert.equal(status.notice, null);
        completed = true;
        break;
      }
      assert.ok(['idle', 'running', 'verifying'].includes(status.state), JSON.stringify(status));
      await delay(30);
    }
    assert.equal(completed, true);
    assert.deepEqual(f.observe().map(row => row.stage), ['work', 'verify']);
    assert.equal(f.verifications().length, 1);
  } finally {
    if (!completed) {
      try { process.kill(launched.pid, 'SIGTERM'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
});

test('failed validator prevents dispatch and refuses to reuse an uncertain observation', t => {
  const f = fixture(t, 'bad-validator');
  const stopped = f.cli(...f.argv('run', 'codex', ['--verify-first']));
  assert.equal(state(stopped, 1, 'needs_input').reason, 'validation_failed');
  assert.equal(JSON.parse(stopped.stderr).reason, 'validation_failed');
  const trace = f.observe();
  assert.deepEqual(trace.map(row => row.stage), ['verify']);
  assert.deepEqual(f.verifications(), []);
  const replay = f.cli(...f.argv('resume', 'codex', ['--verify-first']));
  assert.equal(state(replay, 1, 'needs_input').reason, 'validation_failed');
  assert.equal(replay.stderr, '');
  assert.deepEqual(f.observe(), trace);
  assert.deepEqual(f.verifications(), []);
});

test('forced live preflight refuses an unsupported checkout and auto can use exit verification', t => {
  const f = fixture(t, 'normal');
  const unsupported = path.join(f.workspace, 'unsupported');
  fs.symlinkSync('report.md', unsupported);
  const refused = f.cli(...f.argv('run', 'claude', ['--live-verification=on']));
  assert.equal(refused.status, 64);
  assert.equal(refused.stdout, '');
  assert.equal(refused.stderr, diagnostic);
  assert.deepEqual(f.status(), { state: 'idle' });
  assert.deepEqual(f.observe(), []);

  fs.unlinkSync(unsupported);
  const passed = state(f.cli(...f.argv('run', 'claude', ['--live-verification=auto'])), 0, 'verified');
  assert.equal(passed.liveVerification, false);
  assert.deepEqual(f.observe().map(row => row.stage), ['work', 'verify']);
  assert.deepEqual(f.observe()[1].ids, ids);
  assert.equal(f.verifications()[0].state, 'completed');
});

test('approval waits remain queryable and an identical response does not launch a second worker', t => {
  const f = fixture(t, 'normal');
  const pending = f.cli(...f.argv('run', 'codex', [], 5, 'needs_input'));
  const wait = state(pending, 1, 'needs_input');
  assert.equal(wait.reason, 'approval_required');
  assert.match(wait.waitId, /^[0-9a-f-]{36}$/);
  assert.equal(f.status().notice.waitId, wait.waitId);
  assert.equal(JSON.parse(pending.stderr).waitId, wait.waitId);
  assert.deepEqual(f.observe(), []);

  const missing = f.cli(...f.argv('resume', 'codex'));
  assert.deepEqual(state(missing, 1, 'needs_input'), wait);
  assert.equal(missing.stderr, '');
  const invalid = f.cli(...f.argv('resume', 'codex', ['--wait', 'unrelated-wait', '--decision', 'approved']));
  assert.deepEqual(state(invalid, 1, 'needs_input'), wait);
  assert.equal(invalid.stderr, '');
  assert.deepEqual(f.observe(), []);

  const approval = f.argv('resume', 'codex', ['--wait', wait.waitId, '--decision', 'approved']);
  const verified = state(f.cli(...approval), 0, 'verified');
  const trace = f.observe();
  assert.deepEqual(trace.map(row => row.stage), ['work', 'verify']);
  assert.deepEqual(state(f.cli(...approval), 0, 'verified'), verified);
  assert.deepEqual(f.observe(), trace);
  assert.equal(f.status().state, 'verified');
  assert.equal(f.verifications().length, 1);
});
