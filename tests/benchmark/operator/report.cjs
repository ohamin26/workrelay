'use strict';

const fs = require('node:fs');

const schedule = ['A', 'B', 'C', 'C', 'B', 'A'];
const operatorActions = ['start', 'change', 'resume', 'help', 'stop'];
const automaticActions = ['auto-resume', 'auto-repair', 'auto-handoff', 'auto-verify'];
const actions = [...operatorActions, ...automaticActions];
const interventionActions = ['resume', 'help', 'stop'];
const turnStatuses = ['completed', 'interrupted', 'failed', 'stopped'];
const turnCounters = ['queueMs', 'operatorMs', 'runMs', 'chars', 'commands', 'responses'];
const tokenFields = ['inputTokens', 'cachedInputTokens', 'outputTokens'];
const fields = ['wave', 'arm', 'input', 'status', 'turns', 'events', 'final'];
const finalFields = ['passed', 'total', 'extra', 'posts', 'matched', 'confirmed', 'sha'];

const whole = value => Number.isSafeInteger(value) && value >= 0;
const hex = (value, length) => typeof value === 'string' && value.length === length && !/[^a-f0-9]/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function validTurn(turn) {
  if (!exactKeys(turn, ['action', 'status', 'usage', ...turnCounters]) ||
      !actions.includes(turn.action) || !turnStatuses.includes(turn.status) ||
      !turnCounters.every(key => whole(turn[key]))) return false;
  if (automaticActions.includes(turn.action) && (turn.queueMs !== 0 || turn.operatorMs !== 0)) return false;
  const { usage } = turn;
  return usage === null || (exactKeys(usage, tokenFields) && tokenFields.every(key => whole(usage[key])) &&
    usage.cachedInputTokens <= usage.inputTokens);
}

function validFinal(final) {
  return exactKeys(final, finalFields) &&
    ['passed', 'total', 'extra', 'posts'].every(key => whole(final[key])) &&
    final.passed <= final.total && final.total <= 11 && final.extra <= 8 &&
    typeof final.matched === 'boolean' && typeof final.confirmed === 'boolean' && hex(final.sha, 40) &&
    (!final.matched || final.posts === 1);
}

function validate(rows, expected = schedule) {
  if (!Array.isArray(rows) || rows.length !== expected.length) throw new Error(
    expected === schedule ? 'Expected all six trials' : 'Expected all ' + expected.length + ' trials');
  for (const [i, row] of rows.entries()) {
    if (!exactKeys(row, fields) || row.arm !== expected[i] || row.wave !== Math.floor(i / 3) + 1 ||
        !hex(row.input, 64) || row.input !== rows[0].input) throw new Error(`Mismatched trial ${i + 1}`);
    const final = row.final;
    const recordedFinal = final === null ? row.status === 'error' : validFinal(final);
    if (!['complete', 'stopped', 'error'].includes(row.status) ||
        !Array.isArray(row.turns) || !row.turns.every(validTurn) ||
        (row.arm !== 'C' && row.turns.some(turn => automaticActions.includes(turn.action))) ||
        !Array.isArray(row.events) || !row.events.every(event => object(event) &&
          typeof event.verb === 'string' && event.verb.length > 0) || !recordedFinal) {
      throw new Error(`Invalid observation at trial ${i + 1}`);
    }
    if (row.status === 'complete' && (final.passed !== 11 || !final.matched || !final.confirmed)) {
      throw new Error(`Incomplete result marked complete at trial ${i + 1}`);
    }
  }
  return rows;
}

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

function duration(turns) {
  const queueMs = sum(turns, 'queueMs');
  const operatorMs = sum(turns, 'operatorMs');
  const machineMs = sum(turns, 'runMs');
  const elapsedWithoutQueueMs = operatorMs + machineMs;
  return { queueMs, operatorMs, machineMs, elapsedWithoutQueueMs, elapsedMs: queueMs + elapsedWithoutQueueMs };
}

function summarize(rows) {
  const turns = rows.flatMap(row => row.turns);
  const interventions = turns.filter(turn => interventionActions.includes(turn.action));
  const calls = turns.filter(turn => turn.action !== 'auto-verify' && (turn.action !== 'stop' || turn.usage !== null));
  const usage = calls.map(turn => turn.usage).filter(value => value !== null);
  const finals = rows.map(row => row.final).filter(value => value !== null);
  const cachedInputTokens = usage.length ? sum(usage, 'cachedInputTokens') : null;
  const outputTokens = usage.length ? sum(usage, 'outputTokens') : null;
  const uncachedInputTokens = usage.length ? sum(usage, 'inputTokens') - cachedInputTokens : null;
  const totalTokens = usage.length ? uncachedInputTokens + cachedInputTokens + outputTokens : null;
  const standardUsd = usage.length ? (20 * uncachedInputTokens + cachedInputTokens + 100 * outputTokens) / 10_000_000 : null;
  const countStatus = status => rows.filter(row => row.status === status).length;
  const reportedActions = turns.some(turn => automaticActions.includes(turn.action)) ? actions : operatorActions;
  const actionsByType = Object.fromEntries(reportedActions.map(action => {
    const selected = turns.filter(turn => turn.action === action);
    return [action, { count: selected.length, ...duration(selected) }];
  }));
  return {
    count: rows.length, complete: countStatus('complete'), stopped: countStatus('stopped'), errors: countStatus('error'),
    startActions: actionsByType.start.count, changeActions: actionsByType.change.count,
    interventions: interventions.length, interventionMs: sum(interventions, 'operatorMs'),
    ...duration(turns),
    turns: turns.filter(turn => turn.action !== 'auto-verify').length,
    measuredTurns: usage.length, missingUsageTurns: calls.length - usage.length,
    cachedInputTokens, uncachedInputTokens, outputTokens, totalTokens, standardUsd,
    passed: sum(finals, 'passed'), total: sum(finals, 'total'), extra: sum(finals, 'extra'), posts: sum(finals, 'posts'),
    matched: finals.filter(final => final.matched).length, confirmed: finals.filter(final => final.confirmed).length,
    actions: actionsByType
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
