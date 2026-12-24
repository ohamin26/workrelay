'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { buildReport, stats } = require('./report.cjs');
const { schedule } = require('./live.cjs');

function records(name) {
  return readFileSync(join(__dirname,name+'.jsonl'),'utf8').trimEnd().split('\n').map(JSON.parse);
}

for (const platform of ['darwin','linux']) {
  test(platform+' checks both execution orders and the installation budget from recorded trials', () => {
    const [meta, ...rows] = records(platform+'-124');
    assert.ok(meta.install.pass);
    assert.equal(meta.install.samples.length, 12);
    verifyComparison(platform, meta, rows);
  });

  test(platform+' preserves the original #121 comparisons without running the retired engine', () => {
    const [meta, ...rows] = records('../comparison/'+platform+'-121');
    assert.equal(meta.commit, 'fcda41ff9861a2590543dfef63197af50abcb53a');
    assert.equal(meta.install.samples.length, 36);
    assert.ok(meta.install.budget.TS.pass && meta.install.budget.TG.pass);
    verifyComparison(platform, meta, rows);
  });
}

function verifyComparison(platform, meta, recordsForOS) {
  assert.equal(meta.environment.platform,platform);
  assert.ok(meta.pass && !meta.interrupted);
  const summaries = recordsForOS.filter(row => row.byEngine);
  assert.equal(summaries.length,15);
  assert.deepEqual(summaries.map(row=>row.scenario),meta.scenariosRequested);
  assert.equal(recordsForOS.length,195);
  for (const summary of summaries) {
    const pairs = recordsForOS.filter(row => row.scenario===summary.scenario && row.trials);
    assert.equal(pairs.length,12);
    for (const [i,pair] of pairs.entries()) {
      assert.equal(pair.pair,i+1);
      assert.deepEqual(pair.order,i%2 ? ['tg','ts']:['ts','tg']);
      assert.deepEqual(pair.trials.map(t=>t.engine),pair.order);
      for (const trial of pair.trials) {
        assert.deepEqual(trial.errors,[]);
        const observed = [trial.start,...trial.resumes,trial.replay].map(step=>step?.result)
          .filter(result=>result && result.state!=='busy').at(-1);
        for(const [field,value] of Object.entries(summary.expected)) assert.deepEqual(observed[field],value);
      }
    }
    for (const engine of ['ts','tg']) {
      const totals = pairs.map(p=>p.trials.find(t=>t.engine===engine).times.totalMs);
      const observed = stats(totals);
      const recorded = summary.byEngine[engine];
      assert.equal(recorded.passed,12);
      assert.equal(recorded.totalMs.median,observed.median);
      assert.ok(Math.abs(recorded.totalMs.sd-observed.sampleSd)<1e-5);
    }
    const {ts,tg}=summary.byEngine;
    const baseline=ts.totalMs.median;
    assert.equal(summary.limit.pass,tg.totalMs.median-baseline<=Math.max(100,0.1*baseline));
  }
}

test('each live observation has a single interruption, a failed check, final verification and a confirmed PR', () => {
  const original=records('codex-darwin');
  const repeat=records('codex-sleep-repeat');
  const identity=({wave,order,arm})=>({wave,order,arm});
  assert.deepEqual(original.map(identity),schedule);
  const affected=row=>row.wave===3 && ['R','T'].includes(row.arm);
  assert.deepEqual(repeat.map(identity),schedule.filter(affected));
  for (const row of [...original,...repeat]) {
    assert.deepEqual(row.turns.filter(t=>t.sent).map(t=>[t.action,t.status]),[['change','interrupted']]);
    assert.ok(row.checks[0].injected && row.checks[0].passed<row.checks[0].total);
    assert.deepEqual(row.checks.at(-1),{passed:11,total:11,injected:false});
    assert.ok(row.posts===1 && row.confirmed);
    const sum=key=>row.turns.reduce((n,t)=>n+t.usage[key],0);
    assert.equal(sum('inputTokens'),row.inputTokens);
    assert.equal(sum('cachedInputTokens'),row.cachedTokens);
    assert.equal(sum('outputTokens'),row.outputTokens);
    assert.equal(row.extra,row.turns.filter(t=>['resume','repair'].includes(t.action)).length);
  }
  const sensitivity=original.map(r=>affected(r)?repeat.find(t=>t.arm===r.arm):r);
  for(const set of [original,sensitivity]) {
    const text=set.map(r=>JSON.stringify(r)).join('\n');
    const report=buildReport(text,['darwin']);
    assert.equal(report.qualifiedRows,24);
    assert.deepEqual(report.issues,[]);
    assert.equal(report.qualification,'scope_only');
    assert.deepEqual(report.comparisons.map(pair => [pair.baselineArm, pair.candidateArm, pair.qualifiedPairs]),
      [['R', 'T', 6], ['RS', 'TS', 6]]);
    for (const pair of report.comparisons) {
      assert.deepEqual(Object.keys(pair.gates).sort(),
        ['additionalInterventions', 'machineMs', 'observedUsd', 'qualityAndHandoff', 'totalTokens']);
      for (const gate of Object.values(pair.gates)) assert.equal(gate.status, 'pass');
    }
    assert.equal(buildReport(text).qualification,'blocked');
  }
});

test('both cutover packages meet the recorded six-pair installation limits against the same archive', () => {
  const first = require('./install-125-darwin.json');
  const final = require('./install-125-final-darwin.json');
  const { stats: sampleStats } = require('../benchmark/balanced/report.cjs');
  assert.deepEqual(final.archives.R, first.archives.R);
  for (const report of [first, final]) {
    assert.equal(report.os, 'darwin');
    assert.equal(report.command, 'init --agent both');
    assert.equal(report.samples.length, 12);
    assert.equal(report.orders.length, 6);
    assert.equal(report.orders.filter(order => order[0] === 'R').length, 3);
    for (const [i, order] of report.orders.entries()) {
      assert.deepEqual([...order].sort(), ['R', 'TS']);
      const pair = report.samples.filter(s => s.round === i + 1);
      assert.deepEqual(pair.map(s => s.variant), order);
      for (const s of pair) {
        assert.equal(s.codexBytes, s.installedBytes);
        assert.equal(s.claudeBytes, s.installedBytes);
      }
    }
    for (const [metric, limit] of Object.entries({ archiveBytes: 1024 ** 2, installedBytes: 4 * 1024 ** 2, initMs: 100 })) {
      const median = variant => {
        const actual = sampleStats(report.samples.filter(s => s.variant === variant).map(s => s[metric]));
        assert.deepEqual(report.summary[variant][metric], actual);
        return actual.median;
      };
      const deltaFromR = median('TS') - median('R');
      assert.ok(deltaFromR <= limit);
      assert.deepEqual(report.gates[metric], { deltaFromR, limit, pass: true });
    }
    assert.equal(report.pass, true);
  }
});
