'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { baseline } = require('./reliability.cjs');

const record = path.resolve(__dirname, '../../../docs/benchmark/recovery-reliability.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('replay covers all six recorded #98 commits and compares the five defects on each', () => {
  const { reference, trials } = read(record);
  const original = fs.readFileSync(baseline.observations, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(reference, baseline.baselineRef);
  assert.equal(original.length, 6);
  assert.deepEqual(trials.map(row => [row.trial, row.sha]),
    original.map(row => [row.wave + row.arm, row.final.sha]));
  for (const { control, defects, snapshotComparisons } of trials) {
    assert.deepEqual([control.passed, control.total, control.failed], [11, 11, {}]);
    assert.equal(Object.keys(control.audit).length, 8);
    assert.ok(Object.values(control.audit).every(value => value === true));
    assert.deepEqual(defects.map(row => row.kind), ['api', 'cli', 'policy', 'tests', 'scope']);
    assert.equal(snapshotComparisons, defects.length + 1);
    for (const { kind, failed, passed, total } of defects) {
      assert.ok(failed.includes(kind));
      assert.equal(total, 11);
      assert.ok(Number.isInteger(passed) && passed >= 0 && passed < total);
      if (kind === 'policy') assert.equal(passed, 4);
    }
  }
});

test('comparison retains the #98 verification, repair and authorization scenarios', () => {
  const { contracts } = read(record);
  const expected = {
    'test-verification-evidence.rb': 31,
    'test-pr-handoff.rb': 49,
    'test-feedback.rb': 5,
    'test-supervisor.rb': 23,
    'test-manage.rb': 3,
    'test-finish.rb': 14,
    'test-repair-guidance.rb': 4,
    'test-supervise-cli.rb': 4,
    'test-live-codex.rb': 5,
    'test-live-claude.rb': 3,
    'test-supervised-process.rb': 9
  };
  assert.equal(contracts.length, Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(contracts.map(row => [row.suite, row.baselineCases])), expected);
  assert.ok(contracts.every(row => row.currentCases >= row.baselineCases));
});
