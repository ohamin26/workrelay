'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { summarize, validate } = require('../operator/report.cjs');

function read(name) {
  const file = path.resolve(__dirname, '../../../docs/benchmark', name + '.jsonl');
  return validate(fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse));
}

const rows = read('efficient');
const before = read('supervised');
const byArm = (list, arm) => summarize(list.filter(row => row.arm === arm));

test('all six trials use the #84 input and repeat the full checks after the interrupted change', () => {
  for (const { arm, input, status, turns, events, final } of rows) {
    assert.equal(input, before[0].input);
    assert.equal(status, 'complete');
    assert.deepEqual(turns.filter(t => t.status === 'interrupted').map(t => t.action), ['change']);
    assert.deepEqual(turns.slice(0, 2).map(t => t.action), ['start', 'change']);
    const checks = events.filter(e => e.verb === 'verify');
    assert.deepEqual(checks.map(e => [e.injected, e.passed, e.total]), [[true, 4, 11], [false, 11, 11]]);
    assert.ok(checks[0].failed.includes('policy'));
    assert.equal(checks[1].revision, final.sha);
    assert.deepEqual([final.passed, final.total, final.extra, final.posts], [11, 11, 8, 1]);
    assert.ok(final.confirmed && final.matched);
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(checks[1]));
    if (arm !== 'C') {
      assert.deepEqual(turns.slice(2).map(t => t.action), ['resume']);
      assert.ok(events.every(e => ['verify', 'list', 'create'].includes(e.verb)));
      assert.ok(events[create].uncertain);
      assert.ok(events.slice(create + 1).some(e => e.verb === 'list' && e.sha === final.sha));
      continue;
    }
    assert.deepEqual(turns.slice(2).map(t => t.action), ['auto-resume', 'auto-repair', 'auto-verify']);
    assert.deepEqual(events.slice(0, 4).map(e => e.verb), ['intake', 'revise', 'save', 'recover']);
    const end = events.find(e => e.verb === 'supervision' && e.state === 'verified');
    assert.deepEqual([end.restarts, end.repairs, end.reason, end.run], [1, 1, null, checks[1].run]);
    assert.ok(events.slice(events.indexOf(end) + 1, create).some(e =>
      e.verb === 'verification-bound' && e.run === end.run && e.revision === final.sha));
    const handoff = events[create];
    assert.equal(handoff.sha, final.sha);
    assert.equal(handoff.blocked, false);
    assert.ok(handoff.directMs > 0 && handoff.directMs <= turns.at(-1).runMs);
    assert.equal(turns.at(-1).usage, null);
  }
});

test('reported measurements count host time once and distinguish cache hits from uncached input', () => {
  for (const [arm, extra, proxy, queue, machine, uncached, cached, output] of [
    ['A', 2, 33099, 41490, 224743, 57551, 1369387, 11041],
    ['B', 2, 31520, 42864, 283002, 59625, 1739030, 13034],
    ['C', 0, 21318, 19184, 239386, 62953, 1263642, 12657]
  ]) {
    const s = byArm(rows, arm);
    assert.deepEqual([s.startActions, s.changeActions, s.interventions], [2, 2, extra]);
    assert.deepEqual([s.operatorMs, s.queueMs, s.machineMs], [proxy, queue, machine]);
    assert.deepEqual([s.uncachedInputTokens, s.cachedInputTokens, s.outputTokens], [uncached, cached, output]);
    assert.equal(s.totalTokens, uncached + cached + output);
    assert.equal(s.elapsedMs, proxy + queue + machine);
    assert.equal(s.elapsedWithoutQueueMs, proxy + machine);
    assert.equal(s.measuredTurns, arm === 'C' ? 8 : 6);
    assert.equal(s.missingUsageTurns, 0);
  }
  const a = byArm(rows, 'A');
  const c = byArm(rows, 'C');
  assert.equal(c.totalTokens - a.totalTokens, -98727);
  assert.equal(c.machineMs - a.machineMs, 14643);
  assert.equal(c.elapsedWithoutQueueMs - a.elapsedWithoutQueueMs, 2862);
  assert.equal(c.elapsedMs - a.elapsedMs, -19444);
  assert.equal(c.totalTokens - byArm(before, 'C').totalTokens, -353538);
});
