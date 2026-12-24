'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { summarize } = require('../operator/report.cjs');
const { repairMs } = require('../repair/report.cjs');
const { intervals } = require('../segments/report.cjs');
const { validate } = require('./schedule.cjs');

const arms = ['A', 'B', 'C'];
const positions = [1, 2, 3];
const ratesPerMillion = { uncachedInput: 2, cachedInput: 0.1, output: 10 };

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n, mean: null, median: null, sd: null };

  const mean = sorted.reduce((sum, value) => sum + value, 0) / n;
  const middle = Math.floor(n / 2);
  const median = n % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const sd = n > 1 ? Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)) : null;
  return { n, mean, median, sd };
}

function phaseDurations(report, phases) {
  const metrics = { ...phases };
  const host = {};
  for (const { phase, durationsMs } of report.marks) {
    if (phase !== 'hostTimes') continue;
    for (const [key, value] of Object.entries(durationsMs ?? {})) {
      if (key.endsWith('Ms') && Number.isFinite(value)) host[key] = (host[key] ?? 0) + value;
    }
  }
  for (const [key, value] of Object.entries(host)) {
    assert.ok(!Object.hasOwn(metrics, key), `Host timing repeats a phase metric: ${key}`);
    metrics[key] = value;
  }
  return metrics;
}

function checkDurations(trace) {
  const starts = new Map();
  const completed = [];
  const unpaired = [];
  for (const mark of trace.marks) {
    const { phase, kind, attempt, ns } = mark;
    const id = `${kind}:${attempt}`;
    if (phase === 'verifyStarted') {
      // A failed validator can restart without a new entry in the event log.
      if (starts.has(id)) unpaired.push(kind);
      starts.set(id, { kind, ns });
    } else if (phase === 'verifyFinished') {
      const start = starts.get(id);
      starts.delete(id);
      if (!start || BigInt(ns) < BigInt(start.ns)) {
        unpaired.push(kind);
      } else {
        completed.push({ kind, ms: Number(BigInt(ns) - BigInt(start.ns)) / 1e6 });
      }
    }
  }
  unpaired.push(...[...starts.values()].map(check => check.kind));
  function total(kinds) {
    if (unpaired.some(kind => kinds.includes(kind))) return null;
    const checks = completed.filter(check => kinds.includes(check.kind));
    return checks.length ? checks.reduce((sum, check) => sum + check.ms, 0) : null;
  }
  return {
    independentChecksMs: total(['direct', 'snapshot', 'final']),
    managedChecksMs: total(['snapshot', 'final']),
    directChecksMs: total(['direct']),
    unpairedVerificationAttempts: unpaired.length
  };
}

function trialMetrics(row, trace, phases) {
  const { actions, ...summary } = summarize([row]);
  const final = row.final;
  const checks = row.events.filter(event => event.verb === 'verify');
  const injected = checks.filter(event => event.injected === true);
  const interruptionCount = row.turns.filter(turn => turn.status === 'interrupted').length;
  const firstTurn = row.turns.find(turn => turn.action === 'start');
  const firstUsage = firstTurn?.usage;
  const usageComplete = summary.missingUsageTurns === 0 && summary.measuredTurns > 0;
  const durations = phaseDurations(trace, phases);
  const checkTimes = checkDurations(trace);
  const automaticVerification = actions['auto-verify'];
  const managedHostMs = durations.intakeWithPreflightMs != null && automaticVerification?.count
    ? durations.intakeWithPreflightMs + (durations.reviseMs ?? 0) + (durations.manualRequestMs ?? 0) +
      automaticVerification.machineMs : null;
  const managedOutsideChecksMs = managedHostMs == null || checkTimes.managedChecksMs == null
    ? null : managedHostMs - checkTimes.managedChecksMs;
  const recoveryTurns = row.turns.filter(turn => !['start', 'change'].includes(turn.action));
  const restart = trace.marks.find(m => m.phase === 'turnStarted' && ['resume', 'auto-resume'].includes(m.action));
  const firstRequest = trace.marks.find(m => m.phase === 'verifyRequested');
  const resumeToFirstRequestMs = restart && firstRequest && BigInt(firstRequest.ns) >= BigInt(restart.ns)
    ? Number(BigInt(firstRequest.ns) - BigInt(restart.ns)) / 1e6 : null;
  const metrics = {
    ...summary,
    ...durations,
    ...checkTimes,
    managedHostMs,
    managedOutsideChecksMs,
    resumeToFirstRequestMs,
    initialWorkMs: actions.start.count ? actions.start.machineMs : null,
    changeWorkMs: actions.change.count ? actions.change.machineMs : null,
    recoveryThroughFinishMs: recoveryTurns.length ? recoveryTurns.reduce((sum, turn) => sum + turn.runMs, 0) : null,
    repairMs: repairMs(checks),
    commands: row.turns.reduce((sum, turn) => sum + turn.commands, 0),
    responses: row.turns.reduce((sum, turn) => sum + turn.responses, 0),
    interruptionCount,
    verificationAttempts: checks.length,
    injectedFailuresDetected: injected.filter(event => event.passed < event.total).length,
    finalVerificationMatched: final ? Number(checks.some(event => !event.injected &&
      event.revision === final.sha && event.passed === 11 && event.total === 11)) : null,
    qualityPass: Number(final?.passed === 11 && final.extra === 8 && final.confirmed &&
      final.matched && final.posts === 1),
    passed: final?.passed ?? null,
    total: final?.total ?? null,
    extra: final?.extra ?? null,
    posts: final?.posts ?? null,
    matched: final ? Number(final.matched) : null,
    confirmed: final ? Number(final.confirmed) : null,
    firstTurnInputTokens: firstUsage?.inputTokens ?? null,
    firstTurnUncachedInputTokens: firstUsage ? firstUsage.inputTokens - firstUsage.cachedInputTokens : null,
    firstTurnCachedInputTokens: firstUsage?.cachedInputTokens ?? null,
    firstTurnOutputTokens: firstUsage?.outputTokens ?? null,
    firstTurnCachedInputRate: firstUsage?.inputTokens ? firstUsage.cachedInputTokens / firstUsage.inputTokens : null,
    observedTotalTokens: summary.totalTokens,
    observedUncachedInputTokens: summary.uncachedInputTokens,
    observedCachedInputTokens: summary.cachedInputTokens,
    observedOutputTokens: summary.outputTokens,
    observedEstimatedUsd: summary.standardUsd
  };
  for (const [stage, turns] of [['change', row.turns.filter(t => t.action === 'change')], ['recovery', recoveryTurns]]) {
    const part = summarize([{ ...row, turns }]);
    for (const field of ['uncachedInputTokens', 'cachedInputTokens', 'outputTokens']) {
      metrics[stage + field[0].toUpperCase() + field.slice(1)] = part.missingUsageTurns ? null : part[field];
    }
  }
  for (const key of ['totalTokens', 'uncachedInputTokens', 'cachedInputTokens', 'outputTokens', 'standardUsd']) {
    if (!usageComplete) metrics[key] = null;
  }
  const inputTokens = usageComplete ? summary.uncachedInputTokens + summary.cachedInputTokens : null;
  metrics.inputTokens = inputTokens;
  metrics.cachedInputRate = inputTokens ? summary.cachedInputTokens / inputTokens : null;

  for (const [action, actionSummary] of Object.entries(actions)) {
    if (!actionSummary.count) continue;
    metrics[`${action}MachineMs`] = actionSummary.machineMs;
    if (action.startsWith('auto-')) continue;
    metrics[`${action}OperatorMs`] = actionSummary.operatorMs;
    metrics[`${action}QueueMs`] = actionSummary.queueMs;
  }
  return metrics;
}

function report(rows, timeline) {
  validate(rows);
  const measurements = intervals(rows, timeline);
  const perTrial = rows.map((row, index) => {
    const { id, ...phases } = measurements[index];
    const { wave, arm, status } = row;
    return { id, wave, arm, startPosition: index % positions.length + 1, status,
      metrics: trialMetrics(row, timeline[index], phases) };
  });
  const pooledInput = perTrial.reduce((sum, trial) => sum + (trial.metrics.inputTokens ?? 0), 0);
  const pooledCached = perTrial.reduce((sum, trial) => sum + (trial.metrics.cachedInputTokens ?? 0), 0);
  const pooledCachedInputRate = pooledInput ? pooledCached / pooledInput : null;
  for (const { metrics } of perTrial) {
    // Keep recorded input and output volumes and replace only the cache ratio.
    const { inputTokens, outputTokens, standardUsd } = metrics;
    let cacheStandardizedUsd = null;
    if (inputTokens != null && pooledCachedInputRate != null) {
      const cached = inputTokens * pooledCachedInputRate;
      cacheStandardizedUsd = (ratesPerMillion.uncachedInput * (inputTokens - cached) +
        ratesPerMillion.cachedInput * cached + ratesPerMillion.output * outputTokens) / 1_000_000;
    } else if (inputTokens === 0) {
      cacheStandardizedUsd = standardUsd;
    }
    metrics.cacheStandardizedUsd = cacheStandardizedUsd;
    metrics.cacheMixCostDeltaUsd = cacheStandardizedUsd == null ? null : standardUsd - cacheStandardizedUsd;
  }
  const keys = [...new Set(perTrial.flatMap(trial => Object.keys(trial.metrics)))];
  const grouped = trials => ({
    n: trials.length,
    metrics: Object.fromEntries(keys.map(key => [key, stats(trials.map(trial => trial.metrics[key]))]))
  });
  const byPosition = trials => Object.fromEntries(positions.map(position =>
    [position, grouped(trials.filter(trial => trial.startPosition === position))]));
  const byArm = Object.fromEntries(arms.map(arm => {
    const trials = perTrial.filter(trial => trial.arm === arm);
    return [arm, { ...grouped(trials), byStartPosition: byPosition(trials) }];
  }));
  const paired = {};
  for (const arm of ['A', 'B']) {
    const differences = perTrial.filter(t => t.arm === 'C').map(trial => {
      const other = perTrial.find(t => t.wave === trial.wave && t.arm === arm);
      return { metrics: Object.fromEntries(keys.map(key => {
        const a = trial.metrics[key];
        const b = other.metrics[key];
        return [key, Number.isFinite(a) && Number.isFinite(b) ? a - b : null];
      })) };
    });
    paired['C-' + arm] = grouped(differences);
  }
  return { ratesPerMillion, pooledCachedInputRate, perTrial, byArm, byStartPosition: byPosition(perTrial), paired };
}

function pairedOverhead({ pairs }) {
  const rows = pairs.map(({ managed, direct, overhead }) => ({
    ...Object.fromEntries(Object.entries(managed).filter(([key]) => key.endsWith('Ms'))),
    ...overhead,
    directFailureMs: direct.failure.wallMs,
    directFinalMs: direct.final.wallMs,
    managedTotalMs: managed.preflightMs + managed.intakeMs + managed.changeMs + managed.supervisedMs,
    deltaVsChecksOnlyMs: overhead.provisionalCheckDeltaMs + overhead.finalCheckDeltaMs +
      overhead.managedOutsideIndependentChecksMs
  }));
  return Object.fromEntries(Object.keys(rows[0]).map(key => [key, stats(rows.map(r => r[key]))]));
}

if (require.main === module) {
  if (![4, 5].includes(process.argv.length)) throw new Error('Usage: node report.cjs RESULTS.jsonl TIMELINE.json [OVERHEAD.json]');
  const [resultsPath, timelinePath, overheadPath] = process.argv.slice(2);
  const rows = fs.readFileSync(resultsPath, 'utf8').trim().split('\n').map(JSON.parse);
  const timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
  const result = report(rows, timeline);
  if (overheadPath) result.offline = pairedOverhead(JSON.parse(fs.readFileSync(overheadPath, 'utf8')));
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { report, stats, pairedOverhead };
