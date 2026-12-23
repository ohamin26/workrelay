'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { repairMs, results } = require('./report.cjs');
const { variants } = require('./replay.cjs');

const dir = path.resolve(__dirname, '../../../docs/benchmark');
const read = name => fs.readFileSync(path.join(dir, name + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const historical = read('efficient');

test('repair duration excludes verification and distinguishes zero, missing and unfinished intervals', () => {
  const fail = { passed: 4, total: 11 };
  const pass = { passed: 11, total: 11 };
  assert.equal(repairMs([fail, { ...fail, repairMs: 25 }, { ...pass, repairMs: 60 }]), 85);
  assert.equal(repairMs([fail, { ...pass, repairMs: 0 }]), 0);
  assert.equal(repairMs([fail, pass]), null);
  assert.equal(repairMs([fail, { ...fail, repairMs: 50 }]), null);
  assert.equal(repairMs([pass]), null);
});

function verified(checks, final) {
  assert.deepEqual(checks.map(c => [c.injected, c.passed, c.total]), [[true, 4, 11], [false, 11, 11]]);
  assert.ok(checks[0].failed.includes('policy'));
  assert.equal(checks[1].revision, final.sha);
  assert.ok(repairMs(checks) > 0);
  assert.equal(final.passed, 11);
  assert.equal(final.total, 11);
  assert.equal(final.extra, 8);
  assert.ok(final.confirmed && final.matched && final.posts === 1);
}

test('each isolated repair starts at its exact #89 failure and receives only the selected features', () => {
  const rows = read('repair-variants');
  assert.equal(rows.length, 20);
  for (const { sample, variant, delivered, status, checks, turns, final } of rows) {
    const original = historical.find(row => row.wave + row.arm === sample).events.find(e => e.verb === 'verify');
    assert.equal(status, 'verified');
    assert.equal(checks[0].head, original.head);
    assert.equal(checks[0].revision, original.revision);
    assert.deepEqual(checks[0].failed, original.failed);
    assert.deepEqual(delivered, variant === 'none' ? [] : variants[variant].split(',').sort());
    assert.equal(turns.length, 1);
    assert.equal(turns[0].action, 'auto-repair');
    assert.ok(turns[0].usage.inputTokens >= turns[0].usage.cachedInputTokens);
    assert.ok(turns[0].usage.outputTokens > 0);
    verified(checks, final);
  }
});

test('both waves record the same failure, verified revision, independent regrade and mock handoff', () => {
  const replay = JSON.parse(fs.readFileSync(path.join(dir, 'repair-regrade.json')));
  const samples = read('repair');
  assert.deepEqual(replay.map(r => r.id), samples.map(r => r.wave + r.arm));
  for (const [index, row] of samples.entries()) {
    const { arm, status, events, final, turns } = row;
    assert.equal(row.input, historical[0].input);
    assert.equal(status, 'complete');
    assert.deepEqual(turns.filter(t => t.status === 'interrupted').map(t => t.action), ['change']);
    const checks = events.filter(e => e.verb === 'verify');
    verified(checks, final);
    const copy = replay[index];
    assert.equal(copy.sha, final.sha);
    assert.deepEqual(copy.passed, checks.map(c => c.passed));
    assert.equal(Object.keys(copy.extra).length, 8);
    assert.ok(Object.values(copy.extra).every(value => value === true));
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(checks[1]));
    if (arm === 'C') {
      assert.deepEqual(turns.map(t => t.action), ['start', 'change', 'auto-resume', 'auto-repair', 'auto-verify']);
      const guidance = events.find(e => e.verb === 'supervision' && e.action === 'repair');
      assert.deepEqual(guidance.features, ['causes', 'diagnostics', 'minimal']);
      const end = events.find(e => e.verb === 'supervision' && e.state === 'verified');
      assert.deepEqual([end.restarts, end.repairs, end.run], [1, 1, checks[1].run]);
      assert.equal(events[create].sha, final.sha);
      assert.ok(events[create].directMs <= turns.at(-1).runMs);
    } else {
      assert.deepEqual(turns.map(t => t.action), ['start', 'change', 'resume']);
      assert.ok(events[create].uncertain);
      assert.ok(events.slice(create + 1).some(e => e.verb === 'list' && e.sha === final.sha));
    }
  }
});

test('published averages include all measured trials, and count cached tokens and repair time once', () => {
  const { byFeature, byArm } = results(dir);
  for (const [variant, ms, tokens] of [
    ['none', 36496.5, 251809.5], ['causes', 28904.5, 219543.75], ['minimal', 30432.25, 231855.5],
    ['diagnostics', 34563.5, 242960.25], ['all', 30667.5, 195047]
  ]) {
    const r = byFeature[variant];
    assert.deepEqual([r.count, r.passed, r.missingUsage, r.repairAverageMs, r.tokenAverage], [4, 4, 0, ms, tokens]);
  }
  for (const [arm, extra, repair, machine, noQueue, elapsed, tokens] of [
    ['A', 1, 6428.5, 143301, 159642.5, 181982, 715780.5],
    ['B', 1, 5400.5, 168977, 185337, 208940, 818000.5],
    ['C', 0, 19760.5, 164213, 179572.5, 185317.5, 634466.5]
  ]) {
    const r = byArm[arm];
    assert.deepEqual([r.count, r.passed, r.missingUsage, r.extraInputs], [2, 2, 0, extra]);
    assert.deepEqual([r.repairAverageMs, r.machineMs, r.withoutQueueMs, r.elapsedMs, r.tokenAverage],
      [repair, machine, noQueue, elapsed, tokens]);
  }
});
