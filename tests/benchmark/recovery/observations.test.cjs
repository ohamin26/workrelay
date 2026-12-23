'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { summarize, validate } = require('../operator/report.cjs');
const { repairMs } = require('../repair/report.cjs');

const dir = path.resolve(__dirname, '../../../docs/benchmark');
const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
const rows = validate(read('recovery.jsonl').trim().split('\n').map(JSON.parse));
const baseline = validate(read('live.jsonl').trim().split('\n').map(JSON.parse));
const replay = JSON.parse(read('recovery-regrade.json'));
const checks = row => row.events.filter(event => event.verb === 'verify');

test('both waves retained the interruption, injected failure, independent regrade and single PR', () => {
  assert.deepEqual(replay.map(r => r.id), rows.map(r => r.wave + r.arm));
  for (const [i, row] of rows.entries()) {
    assert.equal(row.input, baseline[i].input);
    assert.equal(row.status, 'complete');
    const { arm, turns, final, events } = row;
    assert.deepEqual(turns.filter(t => t.status === 'interrupted').map(t => t.action), ['change']);
    const [failure, pass] = checks(row);
    assert.deepEqual(checks(row).map(c => [c.injected, c.passed, c.total]), [[true, 4, 11], [false, 11, 11]]);
    assert.ok(failure.failed.includes('policy') && repairMs(checks(row)) > 0);
    assert.equal(pass.revision, final.sha);
    assert.deepEqual([final.passed, final.total, final.extra, final.posts, final.confirmed, final.matched],
      [11, 11, 8, 1, true, true]);
    assert.equal(replay[i].sha, final.sha);
    assert.deepEqual(replay[i].passed, [4, 11]);
    assert.equal(Object.keys(replay[i].extra).length, 8);
    assert.ok(Object.values(replay[i].extra).every(Boolean));
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(pass));
    if (arm === 'C') {
      assert.deepEqual(turns.map(t => t.action), ['start', 'change', 'auto-resume', 'auto-verify']);
      const nested = events.slice(events.indexOf(failure) + 1, events.indexOf(pass));
      assert.deepEqual(nested.map(e => e.verb), ['live-feedback', 'provider-closed']);
      assert.equal(nested[0].action, 'repair');
      assert.deepEqual(nested[0].features, ['causes', 'diagnostics', 'minimal']);
      assert.equal(failure.snapshot, failure.revision);
      assert.deepEqual(failure.regression, {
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
    ['A', 2, 9705, 199201, 36587, 33708, 65625, 1354021, 8962, 3562721],
    ['B', 2, 8526, 274793, 32371, 36698, 76485, 1781376, 12052, 4516276],
    ['C', 0, 18662, 213570, 24834, 13299, 83804, 1100879, 10467, 3823659]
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
