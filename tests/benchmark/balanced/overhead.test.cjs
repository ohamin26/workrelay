'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTrials, managedTimings, verifyPair } = require('./overhead.cjs');

test('historical bundle references preserve the failure HEAD and alternate replay order', () => {
  const trials = loadTrials();
  assert.deepEqual(trials.map(trial => [trial.id, trial.order.join('/')]), [
    ['1A', 'direct/managed'], ['1B', 'managed/direct'], ['1C', 'direct/managed'],
    ['2C', 'managed/direct'], ['2B', 'direct/managed'], ['2A', 'managed/direct']
  ]);
  assert.equal(new Set(trials.map(trial => trial.initial.revision)).size, trials.length);
  for (const trial of trials) assert.equal(trial.initial.head, trial.sha);
});

test('managed phase breakdown subtracts each timed check and the handoff once', () => {
  const phase = (name, attempt, ms) => ({ phase: name, attempt, ns: String(ms * 1e6) });
  const marks = [
    phase('verifyStarted', 1, 200),
    phase('verifyFinished', 1, 2200),
    { phase: 'snapshotPhases', attempt: 1, isolated: true,
      durationsMs: { snapshotPrepareMs: 700, isolatedMs: 900, snapshotAfterMs: 200,
        validatorMs: 720, diagnosticMs: 140 } },
    phase('verifyStarted', 2, 2300),
    phase('verifyFinished', 2, 3100)
  ];
  assert.deepEqual(managedTimings(marks, 4000, 600), {
    supervisedMs: 4000, failureMs: 2000, finalMs: 800, handoffMs: 600, supervisorOtherMs: 600,
    snapshotPrepareMs: 700, snapshotAfterMs: 200, validatorMs: 720, diagnosticMs: 140,
    isolationAndStartupMs: 40, snapshotLaunchMs: 200
  });
  assert.throws(() => managedTimings(marks, 3000, 600));
  assert.throws(() => managedTimings(marks.filter(mark => !('isolated' in mark)), 4000, 600));
});

test('paired replay requires matching input, verdict, and handoff', () => {
  const { initial, final, ...trial } = loadTrials()[0];
  const pass = { passed: final.passed, total: final.total, failed: [] };
  const direct = { failure: { input: initial.revision, result: initial }, final: { input: 'clean', result: pass } };
  const managed = {
    failure: { ...initial, snapshot: initial.revision },
    final: { revision: final.sha, ...pass },
    confirmed: true
  };
  const historical = { initial, final, ...trial };
  verifyPair(historical, direct, managed, 'clean');
  assert.throws(() => verifyPair(historical, direct, { ...managed, confirmed: false }, 'clean'));
  assert.throws(() => verifyPair(historical, direct, { ...managed, failure: { ...initial, snapshot: 'wrong' } }, 'clean'));
  assert.throws(() => verifyPair(historical, direct, { ...managed, final: { ...managed.final, passed: 10 } }, 'clean'));
});
