'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { summarize, validate } = require('./report.cjs');

function turn(action, properties = {}) {
  return {
    action, queueMs: 11, operatorMs: 13, runMs: 17, chars: 19, status: 'completed', commands: 1, responses: 1,
    usage: { inputTokens: 200, cachedInputTokens: 150, outputTokens: 10 }, ...properties
  };
}

function observations() {
  return Array.from('ABCCBA', (arm, index) => ({
    wave: index < 3 ? 1 : 2, arm, status: 'complete', input: 'a'.repeat(64),
    turns: [turn('start'), turn('change', { status: 'interrupted' }), turn('resume')],
    events: [{ verb: 'check', passed: 11 }],
    final: { passed: 11, total: 11, extra: 8, posts: 1, matched: true, confirmed: true, sha: 'b'.repeat(40) }
  }));
}

test('requires the frozen order, complete schedule and common input', () => {
  const rows = observations();
  assert.equal(validate(rows), rows);
  assert.throws(() => validate(rows.slice(0, -1)), /all six trials/);
  rows[1].input = 'c'.repeat(64);
  assert.throws(() => validate(rows), /Mismatched trial 2/);
  assert.throws(() => validate(observations().reverse()), /Mismatched trial 1/);
});

test('requires final verification and one confirmed matching PR for declared success', () => {
  for (const patch of [{ passed: 10 }, { passed: 10, total: 10 }, { confirmed: false }, { matched: false },
    { posts: 2 }, { sha: null }]) {
    const rows = observations();
    Object.assign(rows[0].final, patch);
    assert.throws(() => validate(rows), /Invalid observation|Incomplete result/);
  }
  const rows = observations();
  rows[0].status = 'error';
  rows[0].final = null;
  assert.equal(validate(rows), rows);
  const summary = summarize(rows);
  assert.equal(summary.count, 6);
  assert.equal(summary.errors, 1);
  assert.equal(summary.complete, 5);
  assert.equal(summary.total, 55);
});

test('rejects malformed turns and token double counting', () => {
  for (const patch of [{ runMs: -1 }, { action: 'typo' },
    { usage: { inputTokens: 200, cachedInputTokens: 201, outputTokens: 10 } }, { extra: true }]) {
    const rows = observations();
    Object.assign(rows[0].turns[0], patch);
    assert.throws(() => validate(rows), /Invalid observation/);
  }
});

test('reconciles operator actions, queue, machine and combined time', () => {
  const rows = observations();
  rows[0].turns.push(turn('help', { operatorMs: 23 }));
  const summary = summarize(validate(rows).filter(row => row.arm === 'A'));
  assert.equal(summary.startActions, 2);
  assert.equal(summary.changeActions, 2);
  assert.equal(summary.interventions, 3);
  assert.equal(summary.interventionMs, 49);
  assert.equal(summary.operatorMs, 101);
  assert.equal(summary.machineMs, 119);
  assert.equal(summary.queueMs, 77);
  assert.equal(summary.elapsedMs, 297);
  assert.equal(summary.elapsedWithoutQueueMs, 220);
  assert.equal(summary.actions.resume.elapsedMs, 82);
  assert.equal(summary.actions.help.operatorMs, 23);
});

test('prices observed token categories separately and counts missing usage', () => {
  const rows = observations();
  rows[0].turns[1].usage = null;
  rows[0].turns.push(turn('stop', { status: 'stopped', usage: null, runMs: 0, commands: 0, responses: 0 }));
  rows[0].status = 'stopped';
  rows[0].final.confirmed = false;
  const summary = summarize(validate(rows).slice(0, 1));
  assert.equal(summary.measuredTurns, 2);
  assert.equal(summary.missingUsageTurns, 1);
  assert.equal(summary.interventions, 2);
  assert.equal(summary.uncachedInputTokens, 100);
  assert.equal(summary.cachedInputTokens, 300);
  assert.equal(summary.outputTokens, 20);
  assert.equal(summary.totalTokens, 420);
  assert.equal(summary.standardUsd, 0.00043);
  const absent = summarize([{ ...rows[0], turns: [turn('start', { usage: null })] }]);
  assert.equal(absent.missingUsageTurns, 1);
  assert.equal(absent.totalTokens, null);
  assert.equal(absent.standardUsd, null);
});
