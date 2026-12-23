'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compareGrades } = require('./reliability.cjs');

const control = {
  input: 'fixture',
  acceptance: { failed: {}, passed: 11, total: 11 },
  audit: Object.fromEntries(Array.from({ length: 8 }, (_, index) => [String(index), true]))
};
const mutation = {
  input: 'mutant',
  acceptance: { failed: { api: 'API result differs.' }, passed: 10, total: 11 },
  audit: null
};

test('the comparison requires the unchanged candidate to pass all acceptance and extra checks', () => {
  assert.equal(compareGrades(control, structuredClone(control), null).passed, 11);
  const weakened = { ...control, audit: { ...control.audit, 0: false } };
  assert.throws(() => compareGrades(weakened, weakened, null));
});

test('the comparison requires the expected failure and identical observations', () => {
  assert.equal(compareGrades(mutation, structuredClone(mutation), 'api').passed, 10);
  assert.throws(() => compareGrades(mutation, mutation, 'cli'), /Expected injected defect/);
  assert.throws(() => compareGrades(mutation, control, 'api'), /Verification result changed/);
});

test('the recorded comparison covers every #84 commit and all five defects per commit', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve(__dirname, '../../../docs/benchmark');
  const original = fs.readFileSync(path.join(dir, 'supervised.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const { reference, trials, contracts } = JSON.parse(fs.readFileSync(path.join(dir, 'efficient-reliability.json')));
  assert.equal(reference, '4cdf7ee192b798ea584bfd2dee65cdc28edde647');
  assert.deepEqual(trials.map(t => [t.trial, t.sha]), original.map(r => [r.wave + r.arm, r.final.sha]));
  assert.equal(trials.length, 6);
  for (const { control, defects } of trials) {
    assert.deepEqual([control.passed, control.total, control.failed], [11, 11, {}]);
    assert.equal(Object.keys(control.audit).length, 8);
    assert.ok(Object.values(control.audit).every(value => value === true));
    assert.deepEqual(defects.map(d => d.kind), ['api', 'cli', 'policy', 'tests', 'scope']);
    for (const { kind, failed, passed, total } of defects) {
      assert.ok(failed.includes(kind) && passed < total && total === 11);
      if (kind === 'policy') assert.equal(passed, 4);
    }
  }
  assert.deepEqual(contracts.map(s => s.baselineCases), [31, 49, 5, 11]);
  assert.ok(contracts.every(s => s.currentCases >= s.baselineCases));
});
