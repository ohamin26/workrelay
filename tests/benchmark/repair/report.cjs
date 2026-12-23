'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validate, summarize } = require('../operator/report.cjs');
const { variants, rounds } = require('./replay.cjs');

function repairMs(checks) {
  const intervals = checks.slice(1).filter((_, i) => checks[i].passed < checks[i].total);
  if (!intervals.length || !checks.length || checks.at(-1).passed < checks.at(-1).total ||
      intervals.some(c => !Number.isSafeInteger(c.repairMs) || c.repairMs < 0)) return null;
  return intervals.reduce((sum, check) => sum + check.repairMs, 0);
}

function report(rows) {
  const totals = summarize(rows);
  const times = rows.map(row => repairMs(row.checks ?? row.events.filter(e => e.verb === 'verify')));
  const repairAverageMs = times.includes(null) ? null : times.reduce((sum, ms) => sum + ms, 0) / times.length;
  const tokenAverage = totals.missingUsageTurns || !totals.measuredTurns ? null : totals.totalTokens / rows.length;
  const passed = rows.filter(r => r.final?.passed === 11 && r.final.extra === 8 &&
    r.final.confirmed && r.final.matched && r.final.posts === 1).length;
  return { count: rows.length, passed, times, repairAverageMs, tokenAverage,
    missingUsage: totals.missingUsageTurns };
}

function results(dir) {
  const read = name => fs.readFileSync(path.join(dir, name + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const isolated = read('repair-variants');
  const full = validate(read('repair'));
  assert.deepEqual(isolated.map(r => [r.round, r.sample, r.variant]), rounds.flatMap(([sample, order], i) =>
    order.map(variant => [i + 1, sample, variant])));
  const byFeature = Object.fromEntries(Object.keys(variants).map(key =>
    [key, report(isolated.filter(r => r.variant === key))]));
  const byArm = Object.fromEntries(['A', 'B', 'C'].map(key => {
    const rows = full.filter(r => r.arm === key);
    const s = summarize(rows);
    return [key, { ...report(rows), extraInputs: s.interventions / rows.length, machineMs: s.machineMs / rows.length,
      proxyMs: s.operatorMs / rows.length, withoutQueueMs: s.elapsedWithoutQueueMs / rows.length,
      elapsedMs: s.elapsedMs / rows.length }];
  }));
  return { byFeature, byArm };
}

if (require.main === module) console.log(JSON.stringify(results(path.resolve(__dirname, '../../../docs/benchmark')), null, 2));

module.exports = { repairMs, results };
