'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { execute, inputs } = require('./snapshot.cjs');

const fixed = '/trusted/bench/recovery/check.cjs';
const work = '/private/work';
const copy = '/private/copied';
const node = '/trusted/node/bin/node';
const resources = ['/trusted/bench', '/trusted/node/lib/node_modules/npm/node_modules/semver'];
const bound = { check: fixed, node, workspace: work, resources };

function doubles({ grade, verified = true, supported = true, available = true, version = 'codex-cli 0.179.0' } = {}) {
  const calls = [];
  return {
    calls,
    ManagedProcess: class {
      constructor(directory, timeout) {
        Object.assign(this, { directory, timeout });
      }
      async call(...args) {
        calls.push(['call', this.directory, this.timeout, ...args]);
        return { code: 0, signal: null, stdout: version };
      }
    },
    VerificationSnapshot: class {
      constructor(directory, runner) {
        assert.equal(directory, work);
        assert.equal(runner.directory, directory);
      }
      async supported() {
        calls.push(['supported']);
        return supported;
      }
      async with(callback) {
        const tentative = await callback(copy);
        calls.push(['recheck']);
        if (!verified) throw Error('Snapshot changed.');
        return tentative;
      }
    },
    async isolationAvailable(executable) {
      calls.push(['available', executable]);
      return available;
    },
    async runIsolated(runner, ...args) {
      calls.push(['isolated', runner.directory, runner.timeout, ...args]);
      return { code: 0, signal: null, stdout: JSON.stringify(grade) };
    },
  };
}

test('snapshot result uses the fixed checker, validates the copy again and preserves the historical JSON protocol', async () => {
  const grade = {
    input: '7'.repeat(64),
    result: { passed: 4, total: 11, failed: { policy: 'Review the stale policy' } },
    regression: { baseline: 'fail', candidate: 'fail', control: 'pass' },
    phases: { validatorMs: 2, diagnosticMs: 3 },
  };
  const api = doubles({ grade });
  const report = await execute(bound, false, api);
  assert.deepEqual(api.calls, [
    ['isolated', copy, 90, [node, fixed, copy], '', copy, resources],
    ['recheck'],
  ]);
  const { phases, isolated, ...body } = report;
  const { phases: originalPhases, ...expected } = grade;
  assert.equal(isolated, true);
  assert.deepEqual(body, expected);
  assert.deepEqual([phases.validatorMs, phases.diagnosticMs], [2, 3]);
  for (const key of ['snapshotPrepareMs', 'isolatedMs', 'snapshotAfterMs']) {
    assert.ok(Number.isFinite(phases[key]) && phases[key] >= 0, key);
  }
  await assert.rejects(execute(bound, false, doubles({ grade, verified: false })), /Snapshot changed/);
});

test('preflight checks actual availability in the runtime, snapshot requirements and the pinned provider version', async () => {
  const api = doubles();
  assert.equal(await execute(bound, true, api), undefined);
  assert.deepEqual(api.calls, [
    ['available', node],
    ['supported'],
    ['call', work, 90, ['codex', '--version'], '', { cwd: work }],
  ]);
  for (const unavailable of [{ available: false }, { supported: false }, { version: 'codex-cli 0.180.0' }]) {
    const rejected = doubles(unavailable);
    await assert.rejects(execute(bound, true, rejected), /supported isolated live host/);
    assert.ok(rejected.calls.every(call => call[0] !== 'isolated'));
  }
});

test('the benchmark allowlist has no workspace overlap or caller-controlled folders', t => {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-qualification-inputs-')));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const work = path.join(temporary, 'work');
  const install = path.join(temporary, 'node');
  const executable = path.join(install, 'bin/node');
  const semver = path.join(install, 'lib/node_modules/npm/node_modules/semver');
  for (const directory of [work, path.dirname(executable), semver]) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(executable, 'fixture executable', { mode: 0o700 });
  const bound = inputs(work, executable);
  assert.equal(bound.workspace, work);
  assert.equal(bound.node, executable);
  assert.equal(bound.resources.length, 2);
  assert.ok(bound.resources[0].endsWith('/tests/benchmark'));
  assert.equal(bound.resources[1], semver);
  assert.throws(() => inputs(semver, executable), /resources must be separate/);
  assert.throws(() => inputs(install, executable), /resources must be separate/);
});
