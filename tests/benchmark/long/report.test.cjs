'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { summarize, validate } = require('./report.cjs');

const input = 'a'.repeat(64);
const sha = 'b'.repeat(40);
const timings = { initial: 30, change: 50, interrupt: 20, recover: 100, repair: 200, handoff: 100 };
const usage = { inputTokens: 100, cachedInputTokens: 70, outputTokens: 10 };
const turn = (stage, overrides = {}) => ({
  stage, status: 'completed', ms: 10, commands: 2, responses: 3, usage: { ...usage }, ...overrides
});
const check = (stage, overrides = {}) => ({
  stage, sha, passed: 10, total: 10, failed: [], decision: 'observe', ...overrides
});

function sample() {
  return ['A', 'B', 'C', 'C', 'B', 'A'].map((arm, i) => ({
    wave: i < 3 ? 1 : 2, arm, input, status: 'complete', reason: null, ms: 510,
    interrupted: true, recovered: true, checkpoint: arm === 'C',
    turns: [turn('initial'), turn('change'), turn('interrupt', { status: 'interrupted', usage: null }),
      turn('recover'), turn('repair'), turn('handoff')],
    checks: [check('initial', { passed: 8, total: 8 }), check('recover'),
      check('injected', { passed: 6, failed: ['policy'], decision: 'repair' }),
      check('repair', { decision: 'handoff_ready' })],
    handoff: { posts: 1, matched: true, blocked: false, reused: true },
    timings: { ...timings }
  }));
}

test('requires exactly six trials in the fixed schedule with a common input', () => {
  assert.doesNotThrow(() => validate(sample()));
  assert.throws(() => validate(sample().slice(1)), /six trials/);
  assert.throws(() => validate(sample().toReversed()), /Mismatched trial/);
  const rows = sample();
  rows[4].input = 'c'.repeat(64);
  assert.throws(() => validate(rows), /Mismatched trial 5/);
});

test('rejects extra fields, filenames in reasons and malformed measurements', () => {
  const cases = [
    row => { row.transcript = 'private'; },
    row => { row.turns[0].transcript = 'private'; },
    row => { row.turns[0].usage.cachedInputTokens = 101; },
    row => { row.turns[0].usage.outputTokens = 0.5; },
    row => { row.checks[0].passed = 9; },
    row => { row.checks[0].failed = ['api', 'api']; },
    row => { row.checks[0].failed = ['other']; },
    row => { row.handoff.url = 'private'; },
    row => { delete row.timings.change; },
    row => { row.reason = '/tmp/probe.log'; },
    row => { row.reason = 'stopped\n'; },
    row => { row.checks[0].sha = 'b'.repeat(39) + '\n'; }
  ];
  for (const edit of cases) {
    const rows = sample();
    edit(rows[0]);
    assert.throws(() => validate(rows));
  }
});

test('keeps stopped trials, incomplete errors, and a failed repair in quality counts', () => {
  const rows = sample();
  Object.assign(rows[0], { status: 'stopped', reason: 'repeated-failure', handoff: null });
  rows[0].checks[1] = check('recover', { passed: 7, failed: ['api'] });
  rows[0].checks[3] = check('repair', { passed: 6, failed: ['policy'], decision: 'stop' });
  Object.assign(rows[5], { status: 'error', reason: 'codex-error', recovered: false, interrupted: false,
    checkpoint: false, turns: [turn('initial', { status: 'failed', usage: null })], checks: [], handoff: null });
  validate(rows);
  const result = summarize(rows);
  assert.equal(result.errors, 1);
  assert.equal(result.stopped, 1);
  assert.equal(result.initialPass, 5);
  assert.deepEqual(result.recoveryScore, { successful: 4, passed: 47, total: 50, trials: 5 });
  assert.equal(result.injectedDetected, 5);
  assert.equal(result.injectedRepaired, 4);
  assert.equal(result.finalPass, 4);
  assert.equal(result.handoffSuccess, 4);
});

test('reports measured token coverage and elapsed stages even when no token data arrived', () => {
  const [row] = sample();
  const result = summarize([row]);
  assert.equal(result.calls, 6);
  assert.equal(result.measuredCalls, 5);
  assert.equal(result.totalTokens, 550);
  assert.equal(result.uncachedInputTokens, 150);
  assert.equal(result.ms, undefined);
  assert.equal(result.totalMs, 510);
  assert.equal(result.stages.interrupt.totalMs, 20);
  assert.equal(result.stages.interrupt.totalTokens, null);
  assert.equal(result.stages.interrupt.responses, 3);
  assert.equal(result.stages.interrupt.commands, 2);
  assert.equal(result.stages.interrupt.measuredCalls, 0);
});
