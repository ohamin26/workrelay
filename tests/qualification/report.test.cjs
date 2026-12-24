'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const { buildReport, stats } = require('./report.cjs');

function trials(platforms = ['darwin', 'linux']) {
  return platforms.flatMap(platform => [1, 2, 3, 4, 5, 6].flatMap(wave => {
    const order = wave % 2 ? ['R', 'T', 'TS', 'RS'] : ['RS', 'TS', 'T', 'R'];
    return order.map((arm, index) => ({
      wave, order: index + 1, arm, platform, provider: 'codex', scenario: 'release',
      input: '9c67beb947df781f9416bbc0f1730577e9deee2519930636578dbe16dacdca96',
      base: '36d6018361ebbcd38d01858f831d372e49123b7f', model: 'gpt-6.2-sol', effort: 'low',
      status: 'complete', passed: 11, total: 11, posts: 1, confirmed: true, initial: 2, extra: 1, human: 0,
      modelMs: 700, verifyMs: 200, otherMs: 100, operatorMs: 123, queueMs: 45, repairMs: 90,
      machineMs: 1000, totalMs: 1168, inputTokens: 1000, cachedTokens: 800, outputTokens: 100,
    }));
  }));
}
const ndjson = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
const report = (rows, platforms) => buildReport(ndjson(rows), platforms);
const same = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-12, [actual, expected].join(' / '));

test('computes mean, median and sample deviation with a visible denominator', () => {
  assert.deepEqual(stats([], 6), { expected: 6, observed: 0, mean: null, median: null, sampleSd: null });
  assert.deepEqual(stats([10], 6), { expected: 6, observed: 1, mean: 10, median: 10, sampleSd: null });
  assert.deepEqual(stats([3, 1, 2]), { expected: 3, observed: 3, mean: 2, median: 2, sampleSd: 1 });
  assert.equal(stats([3, 2, 1, 4, 6, 5]).median, 3.5);
});

test('the full cohort gives both comparisons on each platform and preserves both run orders', () => {
  const input = trials();
  const result = report(input);
  assert.equal(result.qualification, 'passed');
  assert.equal(result.expectedRows, 48);
  assert.equal(result.recordedRows, 48);
  assert.equal(result.qualifiedRows, 48);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.comparisons.map(p => [p.platform, p.baselineArm, p.candidateArm]),
    [['darwin', 'R', 'T'], ['darwin', 'RS', 'TS'], ['linux', 'R', 'T'], ['linux', 'RS', 'TS']]);
  for (const pair of result.comparisons) {
    assert.equal(pair.expectedPairs, 6);
    assert.equal(pair.qualifiedPairs, 6);
    assert.ok(Object.values(pair.gates).every(gate => gate.status === 'pass'));
    const first = pair.baselineArm === 'R';
    assert.deepEqual(pair.waves.map(w => w.baselineOrder < w.candidateOrder),
      [first, !first, first, !first, first, !first]);
    assert.equal(pair.candidate.metrics.inputTokens.mean, 1000);
    assert.equal(pair.candidate.metrics.uncachedTokens.mean, 200);
    assert.equal(pair.candidate.metrics.totalTokens.mean, 1100);
    assert.equal(pair.candidate.metrics.proxy.mean, 3);
    same(pair.baseline.metrics.observedUsd.median, 0.00148);
    same(pair.candidate.metrics.normalizedUsd.median, 0.00148);
  }
  assert.equal(result.historicalRate.model, 'gpt-6.2-sol');
  assert.match(result.historicalRate.sourceIssue, /\/issues\/114$/);
});

test('normalizes cached tokens with the pooled weighted ratio for each runtime pair', () => {
  const input = trials().map(row => row.platform !== 'darwin' ? row : {
    ...row, ...(row.arm === 'R' ? { inputTokens: 100, cachedTokens: 90 } :
      row.arm === 'T' ? { inputTokens: 1000, cachedTokens: 100 } : {}),
  });
  const [direct, supervised] = report(input).comparisons;
  same(direct.cacheNormalization.pooledCacheRate, 190 / 1100);
  same(supervised.cacheNormalization.pooledCacheRate, 0.8);
  assert.equal(direct.cacheNormalization.cached, 6 * 190);
  assert.equal(direct.cacheNormalization.input, 6 * 1100);
  same(direct.baseline.metrics.observedUsd.mean, (10 * 2 + 90 * 0.10 + 100 * 10) / 1e6);
  same(direct.candidate.metrics.observedUsd.mean, (900 * 2 + 100 * 0.10 + 100 * 10) / 1e6);
  const normalized = (inputTokens => (inputTokens * (1 - 190 / 1100) * 2 +
    inputTokens * 190 / 1100 * 0.10 + 100 * 10) / 1e6);
  same(direct.baseline.metrics.normalizedUsd.median, normalized(100));
  same(direct.candidate.metrics.normalizedUsd.median, normalized(1000));
});

test('applies relative caps to observed medians and detects a single paired intervention increase', () => {
  const input = trials().map(row => {
    if (row.arm !== 'T') return row;
    const extra = row.platform === 'darwin' && row.wave === 5 ? 2 : 1;
    const speed = row.platform === 'darwin' ? 100 : 101;
    return { ...row, extra, otherMs: row.otherMs + speed, machineMs: row.machineMs + speed,
      totalMs: row.totalMs + speed, cachedTokens: row.cachedTokens - 100, outputTokens: row.outputTokens + 55 };
  });
  const result = report(input);
  assert.equal(result.qualification, 'failed');
  const [darwin, , linux] = result.comparisons;
  assert.equal(darwin.gates.machineMs.status, 'pass');
  assert.equal(linux.gates.machineMs.status, 'fail');
  assert.equal(darwin.gates.observedUsd.status, 'fail');
  assert.equal(darwin.gates.totalTokens.status, 'pass');
  assert.equal(darwin.gates.additionalInterventions.status, 'fail');
  assert.deepEqual(darwin.gates.additionalInterventions.increasedWaves, [5]);
  assert.equal(darwin.pairedDeltas.extra.median, 0);
});

test('preserves failed or incomplete records and blocks on missing trials or an explicit exclusion', () => {
  const rows = trials();
  rows[0].status = 'stopped';
  rows[1].excluded = true;
  rows[2].operatorMs = null;
  rows[3].cachedTokens = 10_000;
  rows[4].extra = null;
  rows[5].totalMs++;
  const result = buildReport(ndjson(rows.slice(0, -1)) + 'not JSON\n');
  assert.equal(result.qualification, 'blocked');
  const issues = result.issues.map(x => x.code);
  for (const code of ['trial_incomplete', 'trial_excluded', 'missing_or_invalid_metric',
    'inconsistent_usage_totals', 'inconsistent_timing_totals', 'malformed_json', 'missing_trial']) {
    assert.ok(issues.includes(code), code);
  }
  const darwin = result.comparisons[0];
  assert.equal(darwin.baseline.recorded, 6);
  assert.equal(darwin.baseline.complete, 5);
  assert.equal(darwin.candidate.recorded, 6);
  assert.equal(darwin.gates.additionalInterventions.status, 'blocked');
  assert.equal(darwin.gates.machineMs.status, 'blocked');
});

test('rejects duplicate slots, rank changes, and scenario or identity drift', () => {
  const rows = trials();
  rows.push({ ...rows[0] });
  rows[1].order = 3;
  rows[2].effort = 'high';
  rows[3].provider = 'claude';
  const result = report(rows);
  assert.equal(result.qualification, 'blocked');
  for (const code of ['duplicate_trial', 'order_mismatch', 'experiment_identity_mismatch', 'unexpected_scenario_or_provider']) {
    assert.ok(result.issues.some(issue => issue.code === code), code);
  }
  assert.equal(result.qualifiedRows, 0);
  assert.equal(result.comparisons[0].recordedPairs, 5);
  assert.equal(result.comparisons[0].cacheNormalization, null);
});

test('measured quality and remote failures cannot qualify a faster run', () => {
  const rows = trials();
  const candidate = rows.find(row => row.arm === 'TS');
  candidate.passed = 10;
  candidate.posts = 2;
  candidate.confirmed = false;
  const result = report(rows);
  assert.equal(result.qualification, 'failed');
  const pair = result.comparisons[1];
  assert.deepEqual(pair.gates.qualityAndHandoff,
    { expectedPerArm: 6, baselinePassed: 6, candidatePassed: 5, status: 'fail' });
  assert.equal(pair.gates.machineMs.status, 'blocked');
});

test('a different model does not use the historical rates and a single OS remains provisional', () => {
  const rows = trials(['darwin']);
  assert.equal(report(rows).qualification, 'blocked');
  assert.equal(report(rows, ['darwin']).qualification, 'scope_only');
  const result = report(rows.map(row => ({ ...row, model: 'another-model' })), ['darwin']);
  assert.equal(result.qualification, 'blocked');
  assert.equal(result.comparisons[0].baseline.metrics.observedUsd.observed, 0);
  assert.ok(result.issues.some(issue => issue.code === 'historical_rate_not_applicable'));
});

test('the CLI emits a useful report and a nonzero exit for an incomplete input', () => {
  const command = path.join(__dirname, 'report.cjs');
  const good = spawnSync(process.execPath, [command, '-'], { input: ndjson(trials()), encoding: 'utf8' });
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).qualification, 'passed');
  const partial = spawnSync(process.execPath, [command, '-'], { input: ndjson(trials(['darwin'])), encoding: 'utf8' });
  assert.equal(partial.status, 1, partial.stderr);
  assert.equal(JSON.parse(partial.stdout).issues.filter(issue => issue.code === 'missing_trial').length, 24);
  const bad = spawnSync(process.execPath, [command, '--wrong'], { encoding: 'utf8' });
  assert.equal(bad.status, 64);
});

test('rejects duplicate JSON keys including fields represented with escapes', () => {
  const text = ndjson(trials()).replace('"status":"complete"', '"sta\\u0074us":"error","status":"complete"');
  const result = buildReport(text);
  assert.equal(result.qualification, 'blocked');
  assert.equal(result.recordedRows, 48);
  assert.ok(result.issues.some(issue => issue.code === 'duplicate_json_key' && issue.line === 1));
});
