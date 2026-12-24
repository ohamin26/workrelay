'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { orders, validate } = require('./schedule.cjs');
const { report, pairedOverhead } = require('./report.cjs');
const { loadTrials, verifyPair } = require('./overhead.cjs');

const dir = path.resolve(__dirname, '../../../docs/benchmark');
const read = name => fs.readFileSync(path.join(dir, name), 'utf8');
const rows = validate(read('balanced.jsonl').trim().split('\n').map(JSON.parse));
const timeline = JSON.parse(read('balanced-timeline.json'));
const replay = JSON.parse(read('balanced-regrade.json'));
const offline = JSON.parse(read('balanced-overhead.json'));
const historical = loadTrials();
const results = report(rows, timeline);

test('operator dispatches and first model turns follow the preregistered orders', () => {
  for (const [i, order] of orders.entries()) {
    const wave = timeline.slice(i * 3, i * 3 + 3);
    assert.equal(wave.map(trace => trace.id[1]).join(''), order);
    for (const phase of ['dispatched', 'turnStarted']) {
      const starts = wave.map(({ marks }) => BigInt(marks.find(m => m.phase === phase && m.action === 'start').ns));
      assert.ok(starts[0] < starts[1] && starts[1] < starts[2]);
    }
  }
});

test('all 18 independent replays and observed PRs match the clean commit after the injected failure', () => {
  assert.equal(rows[0].input, JSON.parse(read('segments.jsonl').split('\n')[0]).input);
  assert.deepEqual(replay.map(r => r.id), rows.map(row => row.wave + row.arm));
  for (const [i, row] of rows.entries()) {
    const { arm, turns, events, status, final } = row;
    assert.equal(status, 'complete');
    assert.deepEqual(turns.filter(t => t.status === 'interrupted').map(t => t.action), ['change']);
    assert.deepEqual(turns.map(t => t.action), arm === 'C'
      ? ['start', 'change', 'auto-resume', 'auto-verify'] : ['start', 'change', 'resume']);
    const { attempts, clean, finalObservationMatch, confirmed, sha } = replay[i];
    assert.ok(clean && finalObservationMatch && confirmed && sha === final.sha);
    assert.deepEqual(attempts.map(e => [e.injected, e.passed, e.total]), [[true, 4, 11], [false, 11, 11]]);
    assert.ok(attempts[0].failed.includes('policy') && attempts[0].input === attempts[0].revision);
    assert.equal(attempts[1].input, replay[i].final.input);
    assert.equal(attempts[1].revision, sha);
    assert.ok(attempts.every(e => e.head === sha));
    assert.equal(Object.keys(replay[i].final.audit).length, 8);
    assert.ok(Object.values(replay[i].final.audit).every(Boolean));
    const checks = events.filter(e => e.verb === 'verify');
    for (const key of ['run', 'revision', 'head', 'passed', 'total']) {
      assert.deepEqual(checks.map(e => e[key]), attempts.map(e => e[key]));
    }
    const after = events.slice(events.indexOf(checks[1]) + 1);
    assert.equal(after.filter(e => e.verb === 'create').length, 1);
    assert.ok(after.some(e => ['list', 'create'].includes(e.verb) && e.sha === sha));
    const { metrics: m } = results.perTrial[i];
    assert.equal(m.qualityPass, 1);
    assert.equal(m.unpairedVerificationAttempts, 0);
    assert.equal(m.measuredTurns, 3);
    assert.equal(m.missingUsageTurns, 0);
    assert.ok(m.repairMs > 0 && m.resumeToFirstRequestMs > 0 && m.feedbackToConfirmedAndTurnCompleteMs > 0);
    assert.equal(m.machineMs, m.initialWorkMs + m.changeWorkMs + m.recoveryThroughFinishMs);
    assert.equal(m.uncachedInputTokens, m.firstTurnUncachedInputTokens + m.changeUncachedInputTokens + m.recoveryUncachedInputTokens);
    if (arm === 'C') {
      assert.ok(events.find(e => e.verb === 'live-preflight').enabled);
      assert.ok(events.find(e => e.verb === 'live-feedback').verifiedRepair);
      assert.equal(after.find(e => e.verb === 'verification-bound').reverifiedCommit, sha);
      assert.notEqual(checks[0].run, checks[1].run);
      assert.ok(timeline[i].marks.find(e => e.phase === 'snapshotPhases').isolated);
      assert.ok(m.providerClosedToNextVerifyMs > 0);
      assert.ok(m.managedOutsideChecksMs > 0 && m.managedHostMs > m.managedOutsideChecksMs);
    } else {
      assert.equal(m.managedHostMs, null);
      assert.equal(m.providerClosedToNextVerifyMs, null);
    }
  }
});

test('six-task totals include every proxy action, notification delay and token class', () => {
  const fields = ['interventions', 'interventionMs', 'operatorMs', 'queueMs', 'machineMs', 'repairMs',
    'uncachedInputTokens', 'cachedInputTokens', 'outputTokens', 'standardUsd'];
  for (const [arm, ...expected] of [
    ['A', 6, 41306, 125732, 150481, 605217, 24288, 186110, 3961377, 29303, 10613877],
    ['B', 6, 37439, 122015, 138635, 762264, 26404, 210039, 4870606, 33935, 12464886],
    ['C', 0, 0, 75213, 82419, 646089, 38984, 231926, 3716973, 30342, 11389693]
  ]) {
    const summary = results.byArm[arm].metrics;
    assert.deepEqual(fields.map(field => {
      assert.equal(summary[field].n, 6);
      return Math.round(summary[field].mean * 6 * (field === 'standardUsd' ? 1e7 : 1));
    }), expected);
  }
});

test('paired offline timings refer to identical historical inputs and exclude model calls', () => {
  assert.equal(offline.modelCalls, 0);
  assert.equal(offline.pairs.length, 6);
  for (const [i, pair] of offline.pairs.entries()) {
    const trial = historical[i];
    assert.deepEqual([pair.id, pair.sha, pair.order], [trial.id, trial.sha, trial.order]);
    verifyPair(trial, pair.direct, pair.managed, pair.input);
    const { managed: m, direct, overhead } = pair;
    const directMs = direct.failure.wallMs + direct.final.wallMs;
    const total = m.preflightMs + m.intakeMs + m.changeMs + m.supervisedMs;
    assert.ok(Math.abs(total - directMs - overhead.managedOutsideIndependentChecksMs -
      overhead.provisionalCheckDeltaMs - overhead.finalCheckDeltaMs) < 0.001);
  }
  assert.equal(pairedOverhead(offline).managedTotalMs.n, 6);
});

test('the historical baseline, direct and OS-isolated checks agree on all 36 inputs', () => {
  const data = JSON.parse(read('balanced-reliability.json'));
  assert.equal(data.reference, '7b412e11dbd404110c539a5c5622577f36cc3803');
  assert.equal(data.snapshotIsolation, 'macOS Seatbelt');
  assert.equal(data.trials.length, 6);
  for (const [i, trial] of data.trials.entries()) {
    assert.equal(trial.sha, historical[i].sha);
    assert.equal(trial.control.input, offline.pairs[i].input);
    assert.equal(trial.control.passed, 11);
    assert.ok(Object.values(trial.control.audit).every(Boolean));
    assert.deepEqual(trial.defects.map(d => d.kind), ['api', 'cli', 'policy', 'tests', 'scope']);
    assert.equal(trial.snapshotComparisons, 6);
    assert.ok(trial.defects.every(d => Object.hasOwn(d.failed, d.kind) && d.passed < 11));
  }
});
