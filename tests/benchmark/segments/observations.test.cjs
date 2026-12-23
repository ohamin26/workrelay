'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { summarize, validate } = require('../operator/report.cjs');
const { repairMs } = require('../repair/report.cjs');
const { intervals } = require('./report.cjs');

const dir = path.resolve(__dirname, '../../../docs/benchmark');
const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
const rows = validate(read('segments.jsonl').trim().split('\n').map(JSON.parse));
const baseline = validate(read('recovery.jsonl').trim().split('\n').map(JSON.parse));
const replay = JSON.parse(read('segments-regrade.json'));
const timeline = JSON.parse(read('segments-timeline.json'));
const checks = row => row.events.filter(event => event.verb === 'verify');

test('both waves retained the interruption, injected failure, independent regrade and single PR', () => {
  assert.deepEqual(replay.map(r => r.id), rows.map(r => r.wave + r.arm));
  for (const [i, row] of rows.entries()) {
    assert.equal(row.input, baseline[i].input);
    assert.equal(row.status, 'complete');
    const { arm, turns, final, events } = row;
    assert.deepEqual(turns.filter(t => t.status === 'interrupted').map(t => t.action), ['change']);
    const [failure, pass] = checks(row);
    assert.equal(failure.injected, true);
    assert.equal(failure.head, final.sha);
    assert.ok(checks(row).slice(1).every(c => !c.injected && c.revision === final.sha && c.total === 11));
    const scores = row.wave === 2 && arm === 'B' ? [4, 11, 11] : [4, 11];
    assert.deepEqual(checks(row).map(c => c.passed), scores);
    assert.ok(failure.failed.includes('policy') && repairMs(checks(row)) > 0);
    assert.equal(pass.revision, final.sha);
    assert.deepEqual([final.passed, final.total, final.extra, final.posts, final.confirmed, final.matched],
      [11, 11, 8, 1, true, true]);
    assert.equal(replay[i].sha, final.sha);
    assert.deepEqual(replay[i].passed, scores);
    assert.equal(Object.keys(replay[i].extra).length, 8);
    assert.ok(Object.values(replay[i].extra).every(Boolean));
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(pass));
    if (arm === 'C') {
      assert.deepEqual(turns.map(t => t.action), ['start', 'change', 'auto-resume', 'auto-verify']);
      const nested = events.slice(events.indexOf(failure) + 1, events.indexOf(pass));
      assert.deepEqual(nested.map(e => e.verb), ['live-feedback', 'provider-closed']);
      assert.equal(nested[0].action, 'repair');
      assert.deepEqual(nested[0].features, ['diagnostics']);
      assert.equal(failure.snapshot, failure.revision);
      assert.equal(nested[0].verifiedRepair, true);
      const { repair, ...regression } = failure.regression;
      assert.equal(repair.path, 'ranges/release-policy.json');
      assert.equal(repair.head, final.sha);
      assert.match(repair.candidateSha256, /^[a-f0-9]{64}$/);
      assert.match(repair.controlSha256, /^[a-f0-9]{64}$/);
      assert.notEqual(repair.candidateSha256, repair.controlSha256);
      assert.deepEqual(regression, {
        criterion: 'tests', baseline: 'fail', candidate: 'fail', control: 'pass'
      });
      assert.equal(nested[0].classification, 'detected_regression');
      assert.equal(nested[0].recheck, true);
      assert.equal(failure.head, pass.head);
      assert.notEqual(failure.run, pass.run);
      assert.equal(events.find(e => e.verb === 'verification-bound').reverifiedCommit, final.sha);
      assert.equal(nested[1].feedback, true);
      assert.ok(nested[1].nestedMs > 0 && nested[1].nestedMs + events[create].directMs <= turns.at(-1).runMs);
      const end = events.find(e => e.verb === 'supervision' && e.state === 'verified');
      assert.deepEqual([end.restarts, end.repairs, end.run], [1, 1, pass.run]);
      assert.ok(events.slice(events.indexOf(end) + 1, create).some(e =>
        e.verb === 'verification-bound' && e.run === end.run && e.revision === final.sha));
      assert.equal(events[create].sha, final.sha);
    } else {
      assert.deepEqual(turns.map(t => t.action), ['start', 'change', 'resume']);
      assert.ok(events[create].uncertain);
      assert.ok(events.slice(create + 1).some(e => e.verb === 'list' && e.sha === final.sha));
    }
  }
});

test('all tokens, proxy activity and repair intervals reconcile with the reported totals', () => {
  for (const [arm, extra, repair, machine, proxy, queue, uncached, cached, output, cost] of [
    ['A', 2, 8596, 170754, 29597, 120059, 72563, 1206351, 8428, 3500411],
    ['B', 2, 31254, 293383, 28909, 82365, 93950, 1796546, 12906, 4966146],
    ['C', 0, 12397, 194810, 22184, 104351, 118474, 1206471, 9952, 4571151]
  ]) {
    const samples = rows.filter(row => row.arm === arm);
    const s = summarize(samples);
    assert.deepEqual([s.startActions, s.changeActions, s.interventions], [2, 2, extra]);
    assert.equal(samples.reduce((ms, row) => ms + repairMs(checks(row)), 0), repair);
    assert.equal(s.machineMs, machine);
    assert.equal(s.operatorMs, proxy);
    assert.equal(s.queueMs, queue);
    assert.equal(s.elapsedWithoutQueueMs, machine + proxy);
    assert.equal(s.elapsedMs, machine + proxy + queue);
    assert.equal(s.measuredTurns, 6);
    assert.equal(s.missingUsageTurns, 0);
    assert.deepEqual([s.uncachedInputTokens, s.cachedInputTokens, s.outputTokens], [uncached, cached, output]);
    assert.equal(20 * s.uncachedInputTokens + s.cachedInputTokens + 100 * s.outputTokens, cost);
    assert.equal(s.totalTokens, uncached + cached + output);
  }
});

test('monotonic observations bound the repair interval and distinguish turn and handoff order', () => {
  const measured = intervals(rows, timeline);
  for (const [i, report] of timeline.entries()) {
    const row = rows[i];
    const { marks } = report;
    assert.equal(report.clock, 'monotonic-ns');
    assert.ok(marks.every((m, j) => j === 0 || BigInt(m.ns) >= BigInt(marks[j - 1].ns)));
    const s = measured[i];
    assert.ok(s.initialVerifyMs > 0);
    assert.ok(s.restorationObservationWindowMs > 0 && s.restorationObservationWindowMs < 23);
    assert.ok(s.feedbackToFirstCommandMs > 0 && s.feedbackToRestoredMs > s.feedbackToFirstCommandMs);
    assert.ok(s.finalVerifyMs > 0 && s.nextVerifyToPassMs >= s.finalVerifyMs);
    assert.ok(s.handoffToConfirmedMs > 0 && s.passToConfirmedMs >= s.handoffToConfirmedMs);
    const repair = s.failureReadyToFeedbackMs + s.feedbackToRestoredMs + s.restoredToNextVerifyMs;
    assert.ok(Math.abs(repair - repairMs(checks(row))) < 2);
    const confirmed = s.feedbackToRestoredMs + s.restoredToNextVerifyMs + s.nextVerifyToPassMs + s.passToConfirmedMs;
    const turn = s.feedbackToRestoredMs + s.restoredToTurnCompleteMs;
    assert.ok(Math.abs(s.feedbackToConfirmedAndTurnCompleteMs - Math.max(confirmed, turn)) < 0.001);
    const preflight = row.events.find(e => e.verb === 'live-preflight');
    if (row.arm === 'C') {
      assert.ok(preflight.enabled && preflight.preflightMs > 0);
      assert.equal(marks.find(m => m.phase === 'snapshotPhases').isolated, true);
      assert.ok(s.snapshotPrepareMs > 0 && s.snapshotAfterMs > 0);
      assert.ok(s.isolatedMs > s.validatorMs + s.diagnosticMs);
      assert.ok(s.providerClosedToNextVerifyMs > 0 && turn < confirmed);
      assert.ok(marks.some(m => m.phase === 'verifyFinished' && m.kind === 'final' && m.passed === 11));
    } else {
      assert.equal(preflight, undefined);
      assert.equal(s.isolatedMs, undefined);
      assert.equal(s.providerClosedToNextVerifyMs, null);
      assert.ok(turn > confirmed);
    }
  }
});
