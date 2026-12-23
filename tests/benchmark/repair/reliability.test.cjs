'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { baseline } = require('./reliability.cjs');

const record = path.resolve(__dirname, '../../../docs/benchmark/repair-reliability.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('reliability replay covers all six recorded #89 commits and detects every injected defect', () => {
  const { reference, trials } = read(record);
  const original = fs.readFileSync(baseline.observations, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(reference, baseline.baselineRef);
  assert.equal(original.length, 6);
  assert.deepEqual(trials.map(row => [row.trial, row.sha]),
    original.map(row => [row.wave + row.arm, row.final.sha]));
  for (const { control, defects } of trials) {
    assert.deepEqual([control.passed, control.total, control.failed], [11, 11, {}]);
    assert.equal(Object.keys(control.audit).length, 8);
    assert.ok(Object.values(control.audit).every(value => value === true));
    assert.deepEqual(defects.map(row => row.kind), ['api', 'cli', 'policy', 'tests', 'scope']);
    for (const { kind, failed, passed, total } of defects) {
      assert.ok(failed.includes(kind));
      assert.equal(total, 11);
      assert.ok(passed >= 0 && passed < total);
      if (kind === 'policy') assert.equal(passed, 4);
    }
  }
});

test('all previously recorded verification and authorization scenarios still pass', () => {
  const { contracts } = read(record);
  assert.deepEqual(contracts.map(row => row.suite), [
    'test-verification-evidence.rb',
    'test-pr-handoff.rb',
    'test-feedback.rb',
    'test-supervisor.rb',
    ...baseline.extraSuites
  ]);
  for (const { baselineCases, currentCases } of contracts) {
    assert.ok(baselineCases > 0 && currentCases >= baselineCases);
  }
});
