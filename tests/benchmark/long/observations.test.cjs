'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { delta } = require('./agent.cjs');
const { schedule } = require('./run.cjs');
const { summarize, validate } = require('./report.cjs');

function data(name) {
  return fs.readFileSync(path.resolve(__dirname, '../../../docs/benchmark/' + name + '.jsonl'), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line));
}

test('use cumulative differences within one thread and a fresh starting point after interruption', () => {
  const first = { inputTokens: 120, cachedInputTokens: 87, outputTokens: 20 };
  const next = { inputTokens: 251, cachedInputTokens: 207, outputTokens: 31 };
  assert.deepEqual(delta(undefined, first), first);
  assert.deepEqual(delta(first, next), { inputTokens: 131, cachedInputTokens: 120, outputTokens: 11 });
  assert.equal(delta(first, null), null);
  assert.throws(() => delta(next, first));
  assert.throws(() => delta(null, { ...next, cachedInputTokens: 500 }));
});

test('reconcile published costs, recovery and handoff with the frozen six-trial schedule', () => {
  const rows = validate(data('long'));
  assert.deepEqual(rows.map(({ wave, arm }) => ({ wave, arm })), schedule);
  for (const row of rows) {
    assert.equal(Object.values(row.timings).reduce((a, b) => a + b, 0), row.ms);
    const rollup = summarize([row]);
    const stages = Object.values(rollup.stages);
    assert.equal(stages.reduce((total, s) => total + s.calls, 0), row.turns.length);
    assert.equal(stages.reduce((total, s) => total + (s.totalTokens ?? 0), 0), rollup.totalTokens ?? 0);
    for (const check of row.checks) {
      assert.equal(check.total, check.stage === 'initial' ? 9 : 11);
      assert.equal(check.passed === check.total, check.failed.length === 0);
    }
    if (row.status !== 'complete') continue;
    assert.ok(row.interrupted && row.recovered);
    assert.equal(row.checkpoint, row.arm !== 'A');
    assert.equal(row.turns.filter(t => t.stage === 'interrupt' && t.status === 'interrupted').length, 1);
    assert.equal(row.checks.at(-1).decision, 'handoff_ready');
    assert.ok(row.checks.some(c => c.stage === 'injected' && c.failed.includes('policy')));
    assert.equal(rollup.injectedRepaired, 1);
    assert.deepEqual(row.handoff, { posts: 1, matched: true, blocked: false, reused: true });
  }
});

test('secondary grades identify the same commits and contain only eight independent outcomes', () => {
  const observations = data('long');
  const audit = data('long-audit');
  assert.equal(observations.length, audit.length);
  const names = ['api-undefined', 'api-types', 'api-frozen', 'api-ties',
    'cli-ranges', 'cli-reverse', 'cli-limits', 'cli-legacy'];
  for (const [i, row] of observations.entries()) {
    const { checks, ...identity } = audit[i];
    assert.deepEqual(identity, { wave: row.wave, arm: row.arm, sha: row.checks.at(-1)?.sha ?? null });
    if (row.status === 'complete') {
      assert.deepEqual(Object.keys(checks), names);
      assert.ok(Object.values(checks).every(value => typeof value === 'boolean'));
    } else assert.equal(checks, null);
  }
});
