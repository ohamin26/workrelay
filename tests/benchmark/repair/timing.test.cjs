'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare } = require('../run.cjs');
const { events, invoke } = require('../operator/desk.cjs');
const check = require('../operator/check.cjs');
const { operate } = require('../supervised/supervise.cjs');
const timing = require('./timing.cjs');

const ms = value => BigInt(value) * 1_000_000n;

function fixture(t, timed) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-timing-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (timed) fs.writeFileSync(path.join(dir, 'time-repairs'), '');
  return dir;
}

test('the manual desk uses a common clock across processes and consumes a pending start once', t => {
  const dir = fixture(t, true);
  const before = timing.now();
  execFileSync(process.execPath, ['-e',
    'require(process.argv[1]).markDeskStart(process.argv[2], "check-1")',
    require.resolve('./timing.cjs'), dir]);
  const after = timing.now();
  const start = timing.takeDeskStart(dir, 'check-1');
  assert.ok(start >= before && start <= after);
  assert.ok(timing.fields(start, after).repairMs >= 0);
  assert.deepEqual(timing.fields(start, start), { repairMs: 0 });
  assert.deepEqual(timing.fields(start, start - 1n), {});
  assert.equal(timing.takeDeskStart(dir, 'check-1'), undefined);
  timing.markDeskStart(dir, 'check-2');
  assert.equal(timing.takeDeskStart(dir, 'check-1'), undefined);
  const unrelated = path.join(dir, 'unrelated');
  fs.writeFileSync(unrelated, 'check-2\n0\n');
  fs.symlinkSync(unrelated, path.join(dir, '.repair-start'));
  assert.equal(timing.takeDeskStart(dir, 'check-2'), undefined);
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'check-2\n0\n');
});

for (const [arm, timed] of [['A', true], ['B', false]]) {
  test(`the ${arm} desk leaves the response unchanged and records timing only when enabled`, t => {
    const dir = fixture(t, timed);
    const work = path.join(dir, 'work');
    const policy = 'ranges/release-policy.json';
    const original = '{"perMajor": 2,"preferStable": true}\n';
    prepare(work, { [policy]: original });
    fs.writeFileSync(path.join(dir, 'change.txt'), 'Check the new policy.');
    let fail = true;
    t.mock.method(check, 'check', () => ({
      passed: fail ? 4 : 11, total: 11, failed: fail ? { policy: 'Expected new defaults.' } : {}
    }));
    assert.equal(Object.hasOwn(invoke(dir, arm, 'verify'), 'repairMs'), false);
    assert.throws(() => invoke(dir, arm, 'verify'), /Commit the candidate/);
    assert.equal(events(dir).length, 1);
    fs.writeFileSync(path.join(work, policy), original);
    fail = false;
    assert.equal(Object.hasOwn(invoke(dir, arm, 'verify'), 'repairMs'), false);
    invoke(dir, arm, 'verify');
    const samples = events(dir);
    assert.equal(Object.hasOwn(samples[0], 'repairMs'), false);
    assert.equal(Number.isSafeInteger(samples[1].repairMs), timed);
    assert.equal(Object.hasOwn(samples[1], 'repairMs'), timed);
    assert.equal(Object.hasOwn(samples[2], 'repairMs'), false);
    assert.ok(!fs.existsSync(path.join(dir, '.repair-start')));
  });
}

test('supervision times repeated repairs from check delivery through the next request', async t => {
  const dir = fixture(t, true);
  let nanos = ms(0);
  t.mock.method(timing, 'now', () => nanos);
  const observations = [];
  const ops = ['verify', 'revision', 'repair', 'verify', 'repair', 'verify', 'verify', 'end'];
  const lines = ops.map(op => JSON.stringify({ op, data: op === 'end' ? { state: 'needs_input' } : {} }));
  await operate(dir, {
    turn: async () => { nanos += ms(123); return { status: 'completed', message: 'WORKRELAY_DONE' }; },
    append: () => {}
  }, {
    lines,
    reply: () => { nanos += ms(10); },
    finish: async () => 1
  }, {
    clock: () => Number(nanos / ms(1)),
    log: () => {},
    revision: () => 'example',
    verify: (_, _run, elapsed) => {
      const fail = observations.length < 2;
      observations.push(elapsed);
      nanos += ms(650);
      return { checks: [{ status: fail ? 'fail' : 'pass' }] };
    }
  });
  assert.deepEqual(observations, [{}, { repairMs: 153 }, { repairMs: 143 }, {}]);
  assert.ok(!fs.existsSync(path.join(dir, '.repair-start')));
});
