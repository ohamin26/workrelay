'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { summarize, validate } = require('../operator/report.cjs');

function measurements(name) {
  const file = path.resolve(__dirname, '../../../docs/benchmark', name + '.jsonl');
  return validate(fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)));
}

const rows = measurements('supervised');
const baseline = measurements('operator');
const byArm = (all, arm) => summarize(all.filter(row => row.arm === arm));

test('the same input, interruption, injected regression and PR checks apply to all six submissions', () => {
  for (const { arm, input, turns, events, final } of rows) {
    assert.equal(input, baseline[0].input);
    assert.equal(turns.filter(t => t.status === 'interrupted').length, 1);
    assert.equal(turns[1].status, 'interrupted');
    assert.deepEqual(turns.slice(0, 2).map(t => t.action), ['start', 'change']);
    const checks = events.filter(e => e.verb === 'verify');
    assert.deepEqual(checks.map(e => [e.injected, e.passed]), [[true, 4], [false, 11]]);
    assert.ok(checks[0].failed.includes('policy'));
    assert.equal(checks[1].revision, final.sha);
    assert.equal(final.extra, 8);
    assert.ok(final.confirmed && final.matched && final.posts === 1);
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(checks[1]));
    if (arm !== 'C') {
      assert.deepEqual(turns.slice(2).map(t => t.action), ['resume']);
      assert.ok(events.every(e => ['verify', 'list', 'create'].includes(e.verb)));
      assert.ok(events[create].uncertain);
      continue;
    }
    assert.deepEqual(turns.slice(2).map(t => t.action), ['auto-resume', 'auto-repair', 'auto-handoff', 'auto-verify']);
    assert.deepEqual(events.slice(0, 4).map(e => e.verb), ['intake', 'revise', 'save', 'recover']);
    const end = events.find(e => e.verb === 'supervision' && e.state === 'verified');
    assert.equal(end.restarts, 1);
    assert.equal(end.repairs, 1);
    assert.equal(end.reason, null);
    assert.equal(end.run, checks[1].run);
    assert.ok(events.slice(events.indexOf(end) + 1, create).some(e =>
      e.verb === 'verification-bound' && e.run === end.run && e.revision === final.sha));
  }
});

test('published totals include automatic turns and all non-model time exactly once', () => {
  for (const [arm, inputs, interventions, operator, machine, queue, tokens] of [
    ['A', 6, 2, 26687, 220335, 37522, 1336240],
    ['B', 6, 2, 25197, 245793, 28731, 1738443],
    ['C', 4, 0, 17118, 241066, 14455, 1692790]
  ]) {
    const s = byArm(rows, arm);
    assert.equal(s.startActions + s.changeActions + s.interventions, inputs);
    assert.deepEqual([s.interventions, s.operatorMs, s.machineMs, s.queueMs, s.totalTokens],
      [interventions, operator, machine, queue, tokens]);
    assert.equal(s.elapsedMs, operator + machine + queue);
    assert.equal(s.measuredTurns, arm === 'C' ? 10 : 6);
    assert.equal(s.missingUsageTurns, 0);
  }
  const before = byArm(baseline, 'C');
  const after = byArm(rows, 'C');
  assert.equal(after.interventions - before.interventions, -2);
  assert.equal(after.elapsedMs - before.elapsedMs, -15355);
  assert.equal(after.elapsedWithoutQueueMs - before.elapsedWithoutQueueMs, 17320);
  assert.equal(after.totalTokens - before.totalTokens, 280659);
});
