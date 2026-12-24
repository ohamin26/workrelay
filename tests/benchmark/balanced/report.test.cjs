'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { orders } = require('./schedule.cjs');
const { report, stats, pairedOverhead } = require('./report.cjs');

const dir = path.resolve(__dirname, '../../../docs/benchmark');
const observations = fs.readFileSync(path.join(dir, 'segments.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const timestamps = JSON.parse(fs.readFileSync(path.join(dir, 'segments-timeline.json'), 'utf8'));
const trials = () => {
  const rows = orders.flatMap((order, index) => [...order].map(arm => {
    const row = observations.find(r => r.arm === arm && r.wave === index % 2 + 1);
    return { ...structuredClone(row), wave: index + 1 };
  }));
  const timeline = rows.map(row => {
    const source = timestamps.find(t => t.id === ((row.wave - 1) % 2 + 1) + row.arm);
    return { ...structuredClone(source), id: row.wave + row.arm };
  });
  return { rows, timeline };
};

test('reports sample standard deviation and ignores unobserved metrics', () => {
  assert.deepEqual(stats([3, 1, null, 2]), { n: 3, mean: 2, median: 2, sd: 1 });
  assert.deepEqual(stats([3, 5]), { n: 2, mean: 4, median: 4, sd: Math.sqrt(2) });
  assert.deepEqual(stats([0]), { n: 1, mean: 0, median: 0, sd: null });
  assert.deepEqual(stats([null, undefined]), { n: 0, mean: null, median: null, sd: null });
});

test('balances positions and reports timings, acceptance and PR outcomes per arm', () => {
  const { rows, timeline } = trials();
  const result = report(rows, timeline);
  const { byArm, byStartPosition, perTrial } = result;
  assert.equal(result.paired['C-A'].metrics.interventions.mean, -1);
  assert.equal(result.paired['C-B'].metrics.interventions.sd, 0);
  assert.equal(result.paired['C-A'].metrics.managedHostMs.n, 0);
  assert.equal(perTrial.length, 18);
  assert.deepEqual(perTrial.slice(0, 6).map(t => [t.id, t.startPosition]),
    [['1A', 1], ['1B', 2], ['1C', 3], ['2C', 1], ['2B', 2], ['2A', 3]]);
  for (const [arm, summary] of Object.entries(byArm)) {
    assert.equal(summary.n, 6);
    assert.ok(Object.values(summary.byStartPosition).every(group => group.n === 2));
    assert.equal(summary.metrics.qualityPass.mean, 1);
    assert.equal(summary.metrics.passed.mean, 11);
    assert.equal(summary.metrics.extra.mean, 8);
    assert.equal(summary.metrics.posts.mean, 1);
    assert.equal(summary.metrics.injectedFailuresDetected.mean, 1);
    assert.equal(summary.metrics.finalVerificationMatched.mean, 1);
    assert.equal(summary.metrics.interventions.mean, arm === 'C' ? 0 : 1);
  }
  assert.ok(Object.values(byStartPosition).every(group => group.n === 6));
  const sample = perTrial.find(t => t.id === '1A').metrics;
  assert.equal(sample.repairMs, 5311);
  assert.equal(sample.machineMs, 89995);
  assert.equal(sample.elapsedMs, 122820);
  assert.equal(sample.elapsedWithoutQueueMs, 103537);
  assert.equal(sample.initialWorkMs + sample.changeWorkMs + sample.recoveryThroughFinishMs, sample.machineMs);
  assert.equal(sample.responses, 21);
  assert.equal(sample.commands, 19);
  assert.equal(sample.firstTurnUncachedInputTokens, 31989);
  assert.equal(sample.finalVerifyMs, 1198.896375);
  assert.equal(sample.totalTokens, 664549);
  assert.equal(sample.standardUsd, 0.2052295);
  assert.equal(sample.managedHostMs, null);
});

test('pairs direct and managed checks before summarizing, without adding nested timings twice', () => {
  const direct = { failure: { wallMs: 10 }, final: { wallMs: 12 } };
  const managed = { preflightMs: 5, intakeMs: 4, changeMs: 6, supervisedMs: 40, handoffMs: 6 };
  const overhead = { provisionalCheckDeltaMs: 8, finalCheckDeltaMs: -1, managedOutsideIndependentChecksMs: 26 };
  const result = pairedOverhead({ pairs: [{ direct, managed, overhead }] });
  assert.equal(result.managedTotalMs.mean, 55);
  assert.equal(result.deltaVsChecksOnlyMs.mean, 55 - 10 - 12);
});

test('reports the cache arithmetic with one shared input-weighted rate', () => {
  const { rows, timeline } = trials();
  const { ratesPerMillion, pooledCachedInputRate, perTrial } = report(rows, timeline);
  assert.deepEqual(ratesPerMillion, { uncachedInput: 2, cachedInput: 0.1, output: 10 });
  assert.equal(pooledCachedInputRate, (1206351 + 1796546 + 1206471) /
    (1206351 + 1796546 + 1206471 + 72563 + 93950 + 118474));
  const { metrics } = perTrial[0];
  const normalized = ((metrics.cachedInputTokens + metrics.uncachedInputTokens) *
    (2 - 1.9 * pooledCachedInputRate) + 10 * metrics.outputTokens) / 1e6;
  assert.ok(Math.abs(metrics.cacheStandardizedUsd - normalized) < 1e-12);
  assert.ok(Math.abs(perTrial.reduce((sum, trial) => sum + trial.metrics.cacheMixCostDeltaUsd, 0)) < 1e-12);
});

test('counts host preparation once and separates managed checks from any direct checks', () => {
  const { rows, timeline } = trials();
  const entry = timeline.find(t => t.id === '1C');
  entry.marks.push(
    { phase: 'hostTimes', durationsMs: { intakeWithPreflightMs: 700 } },
    { phase: 'hostTimes', durationsMs: { reviseMs: 40, ignored: 100 } },
    { phase: 'hostTimes', durationsMs: { reviseMs: 60 } },
    { phase: 'verifyStarted', kind: 'direct', attempt: 3, ns: '1000000' },
    { phase: 'verifyFinished', kind: 'direct', attempt: 3, ns: '2000000', passed: 11, total: 11 });
  const { perTrial, byArm } = report(rows, timeline);
  const { metrics } = perTrial.find(t => t.id === '1C');
  assert.equal(metrics.reviseMs, 100);
  assert.equal(metrics.ignored, undefined);
  assert.equal(metrics.managedHostMs, 700 + 100 + 4646);
  assert.equal(metrics.directChecksMs, 1);
  assert.equal(metrics.managedChecksMs, 2499.422417 + 1154.558208);
  assert.equal(metrics.managedOutsideChecksMs, 5446 - metrics.managedChecksMs);
  assert.equal(metrics.independentChecksMs, metrics.managedChecksMs + 1);
  assert.equal(byArm.C.metrics.managedHostMs.n, 1);
  assert.equal(byArm.A.metrics.managedHostMs.n, 0);
});

test('keeps failed trials and avoids charging incomplete usage as a full trial', () => {
  const { rows, timeline } = trials();
  const row = rows[0];
  row.status = 'error';
  row.final = null;
  row.turns[0].usage = null;
  const check = timeline[0].marks.findLast(mark => mark.phase === 'verifyFinished');
  timeline[0].marks.splice(timeline[0].marks.indexOf(check), 1);
  const result = report(rows, timeline);
  const { status, metrics } = result.perTrial[0];
  assert.equal(status, 'error');
  assert.equal(metrics.qualityPass, 0);
  assert.equal(metrics.passed, null);
  assert.equal(metrics.missingUsageTurns, 1);
  assert.ok(metrics.observedEstimatedUsd > 0);
  assert.equal(metrics.standardUsd, null);
  assert.equal(metrics.cacheStandardizedUsd, null);
  assert.equal(metrics.independentChecksMs, null);
  assert.equal(metrics.unpairedVerificationAttempts, 1);
  assert.equal(result.byArm.A.metrics.qualityPass.n, 6);
  assert.equal(result.byArm.A.metrics.standardUsd.n, 5);
});
