'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { fixture } = require('./cli-fixture.cjs');

const diagnostic = 'Cannot start or inspect supervision. Check options, task lock, private files and validator.\n';

async function waitFor(f, expected) {
  for (let index = 0; index < 100; index++) {
    const status = f.status();
    assert.equal(status.status, 0, status.stderr);
    const result = JSON.parse(status.stdout);
    if (result.state === expected) return result;
    await delay(30);
  }
  assert.fail('Supervisor did not reach state ' + expected);
}

test('resume accepts paired decision and wait IDs with the original inputs', async t => {
  const f = await fixture(t);
  const args = [...f.flags, '--validator', 'exit', '--decision', 'approved', '--wait', 'wait-fixture'];
  const initial = f.status();
  assert.equal(initial.status, 0);
  assert.deepEqual(JSON.parse(initial.stdout), { state: 'idle' });
  for (const [operation, flags] of [
    ['run', args],
    ['resume', args.slice(0, -2)],
    ['resume', [...args, '--live-verification', '--live-verification=off']],
    ['resume', [...args, '--timeout', '-1']],
    ['--workrelay-background-child', ['resume', ...args]],
    ['status', args],
  ]) {
    const bad = f.command('supervise', operation, ...flags);
    assert.equal(bad.status, 64, bad.stderr);
    assert.equal(bad.stdout, '');
    assert.equal(bad.stderr, diagnostic);
  }
  const good = f.command('supervise', 'resume', ...args, '--live-verification', '--timeout', '+1_800');
  assert.equal(good.status, 0, good.stderr);
  const recorded = JSON.parse(good.stdout);
  assert.equal(recorded.liveVerification, true);
  assert.equal(recorded.timeout, 1800);
  assert.equal(recorded.resume, true);
  assert.equal(recorded.wait, 'wait-fixture');
  assert.equal(recorded.decision, 'approved');
  assert.equal(Object.hasOwn(recorded, 'notice'), false);
});

test('background acknowledgement requires the lock and closes the capture pipes', async t => {
  const f = await fixture(t);
  const args = ['supervise', 'run', ...f.flags, '--validator', 'wait-for-signal', '--live-verification', '--background'];
  const launch = f.command(...args);
  assert.equal(launch.status, 0, launch.stderr);
  assert.equal(launch.stderr, '');
  const job = JSON.parse(launch.stdout);
  assert.equal(job.state, 'launched');
  assert.equal(job.liveVerification, true);
  assert.ok(Number.isSafeInteger(job.pid) && job.pid > 1 && job.pid !== process.pid);
  let cancelled = false;
  try {
    assert.equal((await waitFor(f, 'running')).provider, 'codex');
    const blocked = f.command(...args);
    assert.equal(blocked.status, 64);
    assert.equal(blocked.stdout, '');
    assert.equal(blocked.stderr, diagnostic);
    const invalid = f.command('supervise', 'run', ...f.flags, '--validator', 'preflight-fails', '--background');
    assert.equal(invalid.status, 64);
    assert.equal(invalid.stdout, '');
    assert.equal(invalid.stderr, diagnostic);
    process.kill(job.pid, 'SIGTERM');
    cancelled = true;
    assert.equal((await waitFor(f, 'cancelled')).reason, 'cancelled');
  } finally {
    if (!cancelled) {
      try { process.kill(job.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
});

test('foreground SIGINT gives the caller the cancelled result', async t => {
  const f = await fixture(t);
  const child = spawn(process.execPath, [
    f.entry, 'supervise', 'run', ...f.flags, '--validator', 'wait-for-signal',
  ], { cwd: f.root, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
  child.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
  const completion = once(child, 'close');
  try {
    await waitFor(f, 'running');
    assert.equal(child.kill('SIGINT'), true);
    assert.deepEqual(await completion, [1, null]);
    assert.equal(stderr, '');
    assert.equal(JSON.parse(stdout).state, 'cancelled');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
});

test('status exposes a background approval wait to the resuming caller', async t => {
  const f = await fixture(t);
  const p = f.command('supervise', 'run', ...f.flags, '--validator', 'wait-for-approval', '--background');
  assert.equal(p.status, 0, p.stderr);
  const saved = await waitFor(f, 'needs_input');
  assert.equal(saved.reason, 'approval_required');
  assert.equal(saved.waitId, 'wait-fixture');
  assert.equal(saved.notice.waitId, 'wait-fixture');
});
