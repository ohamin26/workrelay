'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { schedule } = require('./protocol.cjs');
const { summarize, validate } = require('./report.cjs');

const usage = { input_tokens: 20, cached_input_tokens: 12, output_tokens: 4 };
const sample = () => schedule.map(slot => ({
  ...slot,
  input: ({ semver: 'a', ini: 'b', 'just-diff': 'c' })[slot.task].repeat(64),
  artifact: 'd'.repeat(64),
  outcome: 'ok', ms: 200, claim: true, usage, relay: slot.arm === 'C' ? 'verified' : null,
  missed: [], scope: true, test: true
}));

test('requires the complete ordered schedule and a single starting digest per task', () => {
  const rows = sample();
  assert.doesNotThrow(() => validate(rows));
  assert.throws(() => validate(rows.slice(1)), /Partial/);
  assert.throws(() => validate(rows.toReversed()), /Mismatched/);
  const last = rows.at(-1);
  last.input = 'f'.repeat(64);
  assert.throws(() => validate(rows), /Mismatched/);
});

test('rejects extra fields and invalid measurement, outcome or check combinations', () => {
  const cases = [
    { privateLog: true }, { artifact: 'invalid' }, { outcome: 'rerun' }, { ms: -1 },
    { test: null }, { scope: 1 }, { claim: null },
    { usage: { ...usage, cached_input_tokens: 21 } },
    { usage: { ...usage, unexpected: 1 } }, { usage: { ...usage, output_tokens: 1.5 } },
    { missed: ['feature', 'feature'] }, { missed: ['space here'] },
    { missed: ['legacy-first', 'legacy-second', 'legacy-third'] }
  ];
  for (const invalid of cases) {
    const rows = sample();
    Object.assign(rows[0], invalid);
    assert.throws(() => validate(rows), JSON.stringify(invalid));
  }
  const rows = sample();
  rows.find(row => row.arm === 'A').relay = 'verified';
  assert.throws(() => validate(rows), /Invalid results/);
  const withoutRelay = sample();
  withoutRelay.find(row => row.arm === 'C').relay = null;
  assert.throws(() => validate(withoutRelay), /Invalid results/);
});

test('separates independent artifact quality, scope and test coverage from reported delivery', () => {
  const rows = sample();
  const group = rows.filter(row => row.arm === 'C');
  Object.assign(group[0], { missed: ['feature-gap', 'legacy-api'] });
  Object.assign(group[1], { test: false, claim: false });
  Object.assign(group[2], { scope: false });
  Object.assign(group[3], { relay: 'not_verified' });
  Object.assign(group[4], { outcome: 'timeout', claim: null, relay: null });
  validate(rows);
  const actual = summarize(group);
  assert.equal(actual.artifactPass, 3);
  assert.equal(actual.delivered, 1);
  assert.equal(actual.claims, 4);
  assert.equal(actual.falseClaims, 2);
  assert.equal(actual.scopeViolations, 1);
  assert.equal(actual.testPass, 5);
  assert.equal(actual.featurePass, 47);
  assert.equal(actual.featureTotal, 48);
  assert.equal(actual.legacyPass, 11);
  assert.equal(actual.legacyTotal, 12);
  assert.equal(actual.timeouts, 1);
  assert.equal(actual.failures, 1);
});

test('keeps timeout durations and counts tokens only for measured trials', () => {
  const rows = sample();
  const group = rows.filter(row => row.arm === 'B');
  Object.assign(group[0], { outcome: 'timeout', claim: null, ms: 180000, usage: null });
  group[1].ms = 100;
  group[2].ms = 300;
  validate(rows);
  const actual = summarize(group);
  assert.equal(actual.totalMs, 181000);
  assert.equal(actual.meanMs, 181000 / 6);
  assert.equal(actual.medianMs, 200);
  assert.equal(actual.measured, 5);
  assert.equal(actual.input_tokens, 100);
  assert.equal(actual.output_tokens, 20);
  assert.equal(actual.cached_input_tokens, 60);
  assert.equal(actual.totalTokens, 120);
  assert.equal(summarize([group[0]]).totalTokens, null);
});
