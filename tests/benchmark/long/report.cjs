'use strict';

const fs = require('node:fs');

const schedule = ['A', 'B', 'C', 'C', 'B', 'A'];
const stages = ['initial', 'change', 'interrupt', 'recover', 'repair', 'handoff'];
const criteria = ['api', 'cli', 'policy', 'tests', 'scope'];
const tokenFields = ['inputTokens', 'cachedInputTokens', 'outputTokens'];
const trialFields = ['wave', 'arm', 'input', 'status', 'reason', 'ms', 'interrupted', 'recovered',
  'checkpoint', 'turns', 'checks', 'handoff', 'timings'];

const whole = value => Number.isSafeInteger(value) && value >= 0;
const boolean = value => typeof value === 'boolean';
const hex = (value, size) => typeof value === 'string' && value.length === size && !/[^a-f0-9]/.test(value);

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validTurn(turn) {
  if (!exactKeys(turn, ['stage', 'status', 'ms', 'commands', 'responses', 'usage']) ||
      !stages.includes(turn.stage) || !['completed', 'interrupted', 'failed'].includes(turn.status) ||
      ![turn.ms, turn.commands, turn.responses].every(whole)) return false;
  const { usage } = turn;
  return usage === null || (exactKeys(usage, tokenFields) && tokenFields.every(key => whole(usage[key])) &&
    usage.cachedInputTokens <= usage.inputTokens);
}

function validCheck(check) {
  return exactKeys(check, ['stage', 'sha', 'passed', 'total', 'failed', 'decision']) &&
    ['initial', 'recover', 'repair', 'injected'].includes(check.stage) && hex(check.sha, 40) &&
    whole(check.passed) && whole(check.total) && check.total > 0 && check.passed <= check.total &&
    Array.isArray(check.failed) && check.failed.every(id => criteria.includes(id)) &&
    new Set(check.failed).size === check.failed.length &&
    ['observe', 'repair', 'handoff_ready', 'stop'].includes(check.decision);
}

function validHandoff(value) {
  return value === null || (exactKeys(value, ['posts', 'matched', 'blocked', 'reused']) &&
    whole(value.posts) && [value.matched, value.blocked, value.reused].every(boolean));
}

function validate(rows) {
  if (!Array.isArray(rows) || rows.length !== schedule.length) throw new Error('Expected all six trials');
  for (const [i, row] of rows.entries()) {
    if (!exactKeys(row, trialFields) || row.arm !== schedule[i] || row.wave !== (i < 3 ? 1 : 2) ||
        !hex(row.input, 64) || row.input !== rows[0].input) throw new Error(`Mismatched trial ${i + 1}`);
    const validReason = row.reason === null || (typeof row.reason === 'string' && row.reason.length <= 64 &&
      row.reason.split('-').every(part => part.length > 0 && !/[^a-z0-9]/.test(part)));
    if (!['complete', 'stopped', 'error'].includes(row.status) || !validReason || !whole(row.ms) ||
        ![row.interrupted, row.recovered, row.checkpoint].every(boolean) ||
        !Array.isArray(row.turns) || !row.turns.every(validTurn) ||
        !Array.isArray(row.checks) || !row.checks.every(validCheck) || !validHandoff(row.handoff) ||
        !exactKeys(row.timings, stages) || !Object.values(row.timings).every(whole)) {
      throw new Error(`Invalid observation at trial ${i + 1}`);
    }
  }
  return rows;
}

const sum = values => values.reduce((total, value) => total + value, 0);
const pass = check => Boolean(check && check.passed === check.total && check.failed.length === 0);

function costs(times, turns) {
  const sorted = times.toSorted((a, b) => a - b);
  const totalMs = sum(sorted);
  const measured = turns.filter(turn => turn.usage !== null);
  const tokens = Object.fromEntries(tokenFields.map(key => [
    key, measured.length ? sum(measured.map(turn => turn.usage[key])) : null
  ]));
  return {
    totalMs, meanMs: sorted.length ? totalMs / sorted.length : null,
    medianMs: sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 : null,
    calls: turns.length, responses: sum(turns.map(turn => turn.responses)), commands: sum(turns.map(turn => turn.commands)),
    measuredCalls: measured.length, ...tokens,
    totalTokens: measured.length ? tokens.inputTokens + tokens.outputTokens : null,
    uncachedInputTokens: measured.length ? tokens.inputTokens - tokens.cachedInputTokens : null
  };
}

function summarize(rows) {
  const count = predicate => rows.filter(predicate).length;
  const firstRecovery = rows.map(row => row.checks.find(check => check.stage === 'recover')).filter(Boolean);
  const turns = rows.flatMap(row => row.turns);
  const injection = row => row.checks.findIndex(check => check.stage === 'injected' && !pass(check));
  return {
    attempts: rows.length,
    completed: count(row => row.status === 'complete'),
    stopped: count(row => row.status === 'stopped'),
    errors: count(row => row.status === 'error'),
    interruptions: count(row => row.interrupted),
    recoveries: count(row => row.recovered),
    checkpoints: count(row => row.checkpoint),
    initialPass: count(row => pass(row.checks.findLast(check => check.stage === 'initial'))),
    recoveryScore: {
      successful: firstRecovery.filter(pass).length, passed: sum(firstRecovery.map(check => check.passed)),
      total: sum(firstRecovery.map(check => check.total)), trials: firstRecovery.length
    },
    injectedDetected: count(row => injection(row) >= 0),
    injectedRepaired: count(row => injection(row) >= 0 &&
      row.checks.slice(injection(row) + 1).some(check => check.stage === 'repair' && pass(check))),
    finalPass: count(row => pass(row.checks.findLast(check => check.stage !== 'initial'))),
    handoffSuccess: count(row => row.handoff?.matched && row.handoff.posts === 1 && !row.handoff.blocked),
    handoffBlocked: count(row => row.handoff?.blocked),
    handoffReused: count(row => row.handoff?.reused),
    ...costs(rows.map(row => row.ms), turns),
    stages: Object.fromEntries(stages.map(stage => {
      const stageTurns = turns.filter(turn => turn.stage === stage);
      const times = rows.map(row => row.timings[stage]);
      return [stage, { timedTrials: times.filter(ms => ms > 0).length, ...costs(times, stageTurns) }];
    }))
  };
}

if (require.main === module) {
  if (process.argv.length !== 3) throw new Error('Usage: node report.cjs RESULTS.jsonl');
  const rows = validate(fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  for (const arm of ['A', 'B', 'C']) {
    console.log(JSON.stringify({ arm, ...summarize(rows.filter(row => row.arm === arm)) }));
  }
}

module.exports = { summarize, validate };
