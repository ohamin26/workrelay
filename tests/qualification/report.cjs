'use strict';

const fs = require('node:fs');

const PLATFORMS = ['darwin', 'linux'];
const ARMS = ['R', 'T', 'RS', 'TS'];
const WAVES = [1, 2, 3, 4, 5, 6];
const ORDERS = {
  odd: ['R', 'T', 'TS', 'RS'],
  even: ['RS', 'TS', 'T', 'R'],
};
const PAIRS = [['R', 'T'], ['RS', 'TS']];
const IDENTITY = {
  input: '9c67beb947df781f9416bbc0f1730577e9deee2519930636578dbe16dacdca96',
  base: '36d6018361ebbcd38d01858f831d372e49123b7f',
  model: 'gpt-6.2-sol',
  effort: 'low',
};
const COUNTS = ['initial', 'extra', 'human', 'passed', 'total', 'posts'];
const TIMES = ['modelMs', 'verifyMs', 'otherMs', 'operatorMs', 'queueMs', 'repairMs', 'machineMs', 'totalMs'];
const TOKENS = ['inputTokens', 'cachedTokens', 'outputTokens'];
const NUMBERS = [...COUNTS, ...TIMES, ...TOKENS];
const RELATIVE_LIMITS = { machineMs: 0.10, observedUsd: 0.10, totalTokens: 0.05 };
const PRICE = {
  model: IDENTITY.model,
  date: '2026-12-24',
  currency: 'USD',
  perTokens: 1_000_000,
  uncachedInput: 2,
  cachedInput: 0.10,
  output: 10,
  source: 'https://github.com/ohamin26/workrelay/blob/main/docs/benchmark/balanced.ko.md#L48',
  sourceIssue: 'https://github.com/ohamin26/workrelay/issues/114',
};

function integer(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function stats(values, expected = values.length) {
  const observed = values.length;
  if (!observed) return { expected, observed, mean: null, median: null, sampleSd: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(observed / 2);
  const median = observed % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const mean = values.reduce((sum, value) => sum + value, 0) / observed;
  const sampleSd = observed < 2 ? null :
    Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (observed - 1));
  return { expected, observed, mean, median, sampleSd };
}

// JSON.parse accepts duplicate keys and retains the last value. The report
// must be able to account for every field exactly as captured in the input.
function hasDuplicateKey(text) {
  const containers = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
    const value = token[0];
    if (value === '{' || value === '[') containers.push(new Set());
    else if (value === '}' || value === ']') containers.pop();
    else if (/^\s*:/.test(text.slice(token.index + value.length))) {
      const key = JSON.parse(value);
      const keys = containers.at(-1);
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

function parse(text) {
  const rows = [];
  const issues = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    if (!lines[index].trim()) {
      if (index !== lines.length - 1) issues.push({ line, code: 'blank_row' });
      continue;
    }
    let row;
    try { row = JSON.parse(lines[index]); } catch { issues.push({ line, code: 'malformed_json' }); continue; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      issues.push({ line, code: 'invalid_row' });
      continue;
    }
    if (hasDuplicateKey(lines[index])) issues.push({ line, code: 'duplicate_json_key' });
    rows.push({ row, line });
  }
  return { rows, issues };
}

function measuredTiming(row) {
  return TIMES.every(field => integer(row[field])) &&
    row.machineMs > 0 && row.machineMs === row.modelMs + row.verifyMs + row.otherMs &&
    row.totalMs === row.machineMs + row.operatorMs + row.queueMs && row.repairMs <= row.totalMs;
}

function tokenUsage(row) {
  if (!TOKENS.every(field => integer(row[field])) || row.cachedTokens > row.inputTokens) return null;
  const input = row.inputTokens;
  const cached = row.cachedTokens;
  const output = row.outputTokens;
  const total = input + output;
  if (!Number.isSafeInteger(total) || total === 0) return null;
  return { input, cached, uncached: input - cached, output, total, cacheRate: input ? cached / input : null };
}

function cost(usage, model, sharedRate = null) {
  if (!usage || model !== PRICE.model) return null;
  const cached = sharedRate === null ? usage.cached : usage.input * sharedRate;
  return ((usage.input - cached) * PRICE.uncachedInput + cached * PRICE.cachedInput + usage.output * PRICE.output) /
    PRICE.perTokens;
}

function quality(row) {
  return row.status === 'complete' && row.passed === 11 && row.total === 11 && row.posts === 1 && row.confirmed === true;
}

function scalar(row, field, rate) {
  let usage;
  if (field === 'proxy') return [row.initial, row.extra, row.human].every(integer) && row.human <= row.initial + row.extra
    ? row.initial + row.extra - row.human : null;
  if (['uncachedTokens', 'totalTokens', 'cacheRate', 'observedUsd', 'normalizedUsd'].includes(field)) {
    usage = tokenUsage(row);
    if (field === 'observedUsd') return cost(usage, row.model);
    if (field === 'normalizedUsd') return rate === null ? null : cost(usage, row.model, rate);
    return usage?.[{ uncachedTokens: 'uncached', totalTokens: 'total', cacheRate: 'cacheRate' }[field]] ?? null;
  }
  return integer(row[field]) ? row[field] : null;
}

const METRICS = [
  ...NUMBERS, 'proxy', 'uncachedTokens', 'totalTokens', 'cacheRate', 'observedUsd', 'normalizedUsd',
];

function summary(entries, rate) {
  const rows = entries.map(entry => entry.row);
  return {
    expected: WAVES.length,
    recorded: rows.length,
    complete: rows.filter(row => row.status === 'complete').length,
    quality: rows.filter(quality).length,
    metrics: Object.fromEntries(METRICS.map(field =>
      [field, stats(rows.map(row => scalar(row, field, rate)).filter(value => value !== null), WAVES.length)])),
  };
}

function rowIssues(entry, platforms) {
  const { row, line } = entry;
  const issues = [];
  const add = (code, detail = {}) => issues.push({ line, code, ...detail });
  if (!platforms.includes(row.platform)) add('unexpected_platform');
  if (row.provider !== 'codex' || row.scenario !== 'release') add('unexpected_scenario_or_provider');
  if (!ARMS.includes(row.arm) || !WAVES.includes(row.wave)) add('unexpected_trial');
  if (!integer(row.order) || row.order < 1 || row.order > ARMS.length) add('invalid_order');
  else if (WAVES.includes(row.wave) && ORDERS[row.wave % 2 ? 'odd' : 'even'][row.order - 1] !== row.arm) {
    add('order_mismatch');
  }
  if (row.status !== 'complete') {
    add('trial_incomplete', { status: ['error', 'stopped'].includes(row.status) ? row.status : 'invalid' });
  }
  if (row.excluded === true || Object.hasOwn(row, 'exclusion') || row.exclusionReason != null) add('trial_excluded');
  for (const [field, expected] of Object.entries(IDENTITY)) {
    if (row[field] !== expected) add('experiment_identity_not_pinned', { field });
  }
  if (row.model !== PRICE.model) add('historical_rate_not_applicable');
  for (const field of NUMBERS) if (!integer(row[field])) add('missing_or_invalid_metric', { field });
  if (!measuredTiming(row)) add('inconsistent_timing_totals');
  if (!tokenUsage(row)) add('inconsistent_usage_totals');
  if (row.initial !== 2 || !integer(row.extra) || !integer(row.human) || row.human > row.initial + row.extra) {
    add('invalid_interventions');
  }
  if (typeof row.confirmed !== 'boolean' ||
      (integer(row.passed) && integer(row.total) && row.passed > row.total)) add('invalid_quality_observations');
  if (!quality(row)) add('quality_or_handoff_failed');
  return issues;
}

function compare(platform, entries, baselineArm, candidateArm, eligible, usable) {
  const baseline = entries.filter(({ row }) => row.arm === baselineArm);
  const candidate = entries.filter(({ row }) => row.arm === candidateArm);
  const paired = WAVES.map(wave => {
    const left = baseline.filter(({ row }) => row.wave === wave);
    const right = candidate.filter(({ row }) => row.wave === wave);
    return [left.length === 1 ? left[0] : null, right.length === 1 ? right[0] : null];
  });
  const ready = paired.filter(([left, right]) => left && right);
  const usages = ready.flat().map(({ row }) => tokenUsage(row));
  const pool = usages.reduce((totals, usage) => usage ? {
    input: totals.input + usage.input, cached: totals.cached + usage.cached,
  } : totals, { input: 0, cached: 0 });
  const cacheRate = ready.length === WAVES.length && usages.every(Boolean) && pool.input > 0 ? pool.cached / pool.input : null;
  const left = summary(baseline, cacheRate);
  const right = summary(candidate, cacheRate);
  const waves = WAVES.map((wave, i) => {
    const [start, end] = paired[i];
    return {
      wave, baselineLine: start?.line ?? null, candidateLine: end?.line ?? null,
      baselineOrder: integer(start?.row.order) ? start.row.order : null,
      candidateOrder: integer(end?.row.order) ? end.row.order : null,
      baselineExtra: integer(start?.row.extra) ? start.row.extra : null,
      candidateExtra: integer(end?.row.extra) ? end.row.extra : null,
      qualifiedRows: !!start && !!end && eligible.has(start.line) && eligible.has(end.line),
    };
  });
  const qualified = waves.every(wave => wave.qualifiedRows);
  const pairedDeltas = Object.fromEntries(METRICS.map(field => [field, stats(ready.flatMap(([start, end]) => {
    const a = scalar(start.row, field, cacheRate);
    const b = scalar(end.row, field, cacheRate);
    return a === null || b === null ? [] : [b - a];
  }), WAVES.length)]));
  const gates = Object.fromEntries(Object.entries(RELATIVE_LIMITS).map(([field, limit]) => {
    const start = left.metrics[field].median;
    const end = right.metrics[field].median;
    const relativeChange = qualified && start !== null && end !== null && start > 0 ? end / start - 1 : null;
    return [field, {
      baselineMedian: start, candidateMedian: end, relativeChange, maxIncrease: limit,
      status: relativeChange === null ? 'blocked' : (relativeChange <= limit + Number.EPSILON ? 'pass' : 'fail'),
    }];
  }));
  const usablePairs = ready.length === WAVES.length &&
    ready.every(([start, end]) => usable.has(start.line) && usable.has(end.line));
  gates.qualityAndHandoff = {
    expectedPerArm: WAVES.length, baselinePassed: left.quality, candidatePassed: right.quality,
    status: !usablePairs ? 'blocked' : left.quality === WAVES.length && right.quality === WAVES.length ? 'pass' : 'fail',
  };
  gates.additionalInterventions = {
    maxIncrease: 0,
    increasedWaves: waves.filter(x => x.baselineExtra !== null && x.candidateExtra !== null &&
      x.candidateExtra > x.baselineExtra).map(x => x.wave),
    status: !qualified ? 'blocked' :
      waves.every(x => x.candidateExtra <= x.baselineExtra) ? 'pass' : 'fail',
  };
  return {
    platform, baselineArm, candidateArm,
    expectedPairs: WAVES.length, recordedPairs: ready.length,
    qualifiedPairs: waves.filter(wave => wave.qualifiedRows).length,
    cacheNormalization: cacheRate === null ? null : { ...pool, pooledCacheRate: cacheRate },
    baseline: left, candidate: right, pairedDeltas, waves, gates,
  };
}

function buildReport(text, platforms = PLATFORMS) {
  if (platforms.length < 1 || new Set(platforms).size !== platforms.length || !platforms.every(p => PLATFORMS.includes(p))) {
    throw new TypeError('Expected one or both planned platforms.');
  }
  const { rows, issues } = parse(text);
  for (const entry of rows) issues.push(...rowIssues(entry, platforms));
  // Pin the request, source commit, model and effort throughout the experiment.
  for (const field of Object.keys(IDENTITY)) {
    if (new Set(rows.map(({ row }) => row[field])).size > 1) issues.push({ code: 'experiment_identity_mismatch', field });
  }

  for (const platform of platforms) {
    const observed = rows.filter(entry => entry.row.platform === platform);
    for (const wave of WAVES) {
      for (const arm of ARMS) {
        const matching = observed.filter(({ row }) => row.wave === wave && row.arm === arm);
        if (matching.length === 0) issues.push({ code: 'missing_trial', platform, wave, arm });
        if (matching.length > 1) {
          for (const { line } of matching) issues.push({ code: 'duplicate_trial', platform, wave, arm, line });
        }
      }
    }
  }

  const blockers = issues.filter(issue => issue.code !== 'quality_or_handoff_failed');
  const inputAligned = !issues.some(issue => issue.code === 'experiment_identity_mismatch');
  const acceptableLines = failures => {
    const invalid = new Set(failures.map(issue => issue.line));
    return new Set(inputAligned ? rows.filter(({ line }) => !invalid.has(line)).map(({ line }) => line) : []);
  };
  const eligible = acceptableLines(issues);
  const usable = acceptableLines(blockers);
  const comparisons = platforms.flatMap(platform => PAIRS.map(([baseline, candidate]) =>
    compare(platform, rows.filter(entry => entry.row.platform === platform), baseline, candidate, eligible, usable)));
  const allPass = comparisons.every(pair => Object.values(pair.gates).every(gate => gate.status === 'pass'));
  const plannedScope = platforms.length === PLATFORMS.length;
  return {
    schemaVersion: 1,
    qualification: blockers.length ? 'blocked' : !allPass ? 'failed' : plannedScope ? 'passed' : 'scope_only',
    scope: { platform: [...platforms], provider: 'codex', scenario: 'release', plannedScope },
    plannedOrders: ORDERS, inputIdentity: IDENTITY,
    historicalRate: PRICE,
    modelCosts: 'Observed usage at the historical token rates. Cache-normalized estimate pools both arms of each comparison. Billing and proxy costs are outside these figures.',
    expectedRows: 24 * platforms.length,
    recordedRows: rows.length,
    qualifiedRows: eligible.size,
    issues, comparisons,
  };
}

function main(args) {
  const [input, option, platform, ...extra] = args;
  if (!input || input.startsWith('--') || extra.length ||
      (option !== undefined && (option !== '--platform' || !PLATFORMS.includes(platform)))) {
    process.stderr.write('Usage: node tests/qualification/report.cjs <trials.jsonl|-> [--platform darwin|linux]\n');
    return 64;
  }
  let result;
  try {
    result = buildReport(fs.readFileSync(input === '-' ? 0 : input, 'utf8'), platform ? [platform] : PLATFORMS);
  } catch {
    process.stderr.write('Could not read the qualification trial data.\n');
    return 64;
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  return result.qualification === 'passed' ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { buildReport, stats };
