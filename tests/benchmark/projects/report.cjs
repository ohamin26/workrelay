'use strict';

const fs = require('node:fs');
const { schedule } = require('./protocol.cjs');

const tokenFields = ['input_tokens', 'cached_input_tokens', 'output_tokens'];
const resultFields = ['input', 'artifact', 'outcome', 'ms', 'claim', 'usage', 'relay', 'missed', 'scope', 'test'];
const outcomes = ['ok', 'timeout', 'error', 'codex', 'ruby', 'route', 'response'];
const checkId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const sha256 = /^[a-f0-9]{64}$/;
const whole = value => Number.isSafeInteger(value) && value >= 0;
const legacy = id => id.startsWith('legacy-');

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validUsage(usage) {
  return usage === null || (exactKeys(usage, tokenFields) && tokenFields.every(key => whole(usage[key])) &&
    usage.cached_input_tokens <= usage.input_tokens);
}

function validMisses(missed) {
  if (!Array.isArray(missed) || !missed.every(id => typeof id === 'string' && checkId.test(id)) ||
      new Set(missed).size !== missed.length) return false;
  const legacyCount = missed.filter(legacy).length;
  return legacyCount <= 2 && missed.length - legacyCount <= 8;
}

function validate(rows) {
  if (rows.length !== schedule.length) throw new Error('Partial or expanded sample');
  const inputs = new Map();
  for (const [i, row] of rows.entries()) {
    const slot = Object.entries(schedule[i]);
    if (!exactKeys(row, [...slot.map(([key]) => key), ...resultFields]) ||
        slot.some(([key, value]) => row[key] !== value) ||
        typeof row.input !== 'string' || !sha256.test(row.input) ||
        typeof row.artifact !== 'string' || !sha256.test(row.artifact) ||
        (inputs.has(row.task) && inputs.get(row.task) !== row.input)) {
      throw new Error(`Mismatched trial ${i + 1}`);
    }
    const validRelay = row.arm === 'C'
      ? ['verified', 'not_verified'].includes(row.relay) || (row.outcome !== 'ok' && row.relay === null)
      : row.relay === null;
    if (!outcomes.includes(row.outcome) || !whole(row.ms) ||
        typeof row.scope !== 'boolean' || typeof row.test !== 'boolean' ||
        ![true, false, null].includes(row.claim) || (row.outcome === 'ok' && row.claim === null) ||
        !validRelay || !validUsage(row.usage) || !validMisses(row.missed)) {
      throw new Error(`Invalid results at trial ${i + 1}`);
    }
    inputs.set(row.task, row.input);
  }
}

function summarize(rows) {
  const count = predicate => rows.filter(predicate).length;
  const passed = row => row.scope && row.test && row.missed.length === 0;
  const attempts = rows.length;
  const times = rows.map(row => row.ms).sort((a, b) => a - b);
  const totalMs = times.reduce((sum, time) => sum + time, 0);
  const measured = rows.filter(row => row.usage !== null);
  const tokens = Object.fromEntries(tokenFields.map(key => [
    key, measured.length ? measured.reduce((sum, row) => sum + row.usage[key], 0) : null
  ]));
  const misses = rows.flatMap(row => row.missed);
  const legacyMisses = misses.filter(legacy).length;
  return {
    attempts,
    artifactPass: count(passed),
    delivered: count(row => passed(row) && row.outcome === 'ok' && row.claim &&
      (row.arm !== 'C' || row.relay === 'verified')),
    claims: count(row => row.claim),
    falseClaims: count(row => row.claim && !passed(row)),
    scopeViolations: count(row => !row.scope),
    testPass: count(row => row.test),
    featurePass: attempts * 8 - (misses.length - legacyMisses),
    featureTotal: attempts * 8,
    legacyPass: attempts * 2 - legacyMisses,
    legacyTotal: attempts * 2,
    failures: count(row => row.outcome !== 'ok'),
    timeouts: count(row => row.outcome === 'timeout'),
    totalMs,
    meanMs: attempts ? totalMs / attempts : null,
    medianMs: attempts ? (times[Math.floor((attempts - 1) / 2)] + times[Math.floor(attempts / 2)]) / 2 : null,
    measured: measured.length,
    ...tokens,
    totalTokens: measured.length ? tokens.input_tokens + tokens.output_tokens : null
  };
}

if (require.main === module) {
  if (process.argv.length !== 3) throw new Error('Usage: node report.cjs RESULTS.jsonl');
  const rows = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
  validate(rows);
  for (const arm of ['A', 'B', 'C']) {
    const group = rows.filter(row => row.arm === arm);
    console.log(JSON.stringify({ arm, task: 'all', ...summarize(group) }));
    for (const task of new Set(group.map(row => row.task))) {
      console.log(JSON.stringify({ arm, task, ...summarize(group.filter(row => row.task === task)) }));
    }
  }
}

module.exports = { summarize, validate };
