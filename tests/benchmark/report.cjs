'use strict';

const fs = require('node:fs');
const { schedule } = require('./protocol.cjs');
const tokens = ['input_tokens', 'cached_input_tokens', 'output_tokens'];

function validate(rows) {
  if (rows.length !== schedule.length) throw new Error('Partial or expanded sample');
  rows.forEach((row, i) => {
    const first = rows.find(r => r.task === row.task);
    if (Object.entries(schedule[i]).some(([key, value]) => row[key] !== value) ||
        !/^[a-f\d]{40}$/.test(row.initial) || !/^[a-f\d]{64}$/.test(row.input) ||
        row.initial !== first.initial || row.input !== first.input) throw new Error('Mismatched trial ' + (i + 1));
    if (!['ok', 'timeout', 'error', 'codex', 'ruby', 'route', 'response'].includes(row.outcome) ||
        !Number.isInteger(row.ms) || row.ms < 0 || typeof row.scope !== 'boolean' ||
        ![true, false, null].includes(row.claim) || (row.outcome === 'ok' && row.claim === null) ||
        ![null, 'verified', 'not_verified'].includes(row.relay) ||
        (row.arm === 'A' ? row.relay !== null : row.outcome === 'ok' && !row.relay) ||
        !Array.isArray(row.missed) || row.missed.some(id => ![1, 2].includes(id)) ||
        new Set(row.missed).size !== row.missed.length ||
        (row.usage !== null && tokens.some(k => !Number.isSafeInteger(row.usage?.[k]) || row.usage[k] < 0))) {
      throw new Error('Invalid results at trial ' + (i + 1));
    }
  });
}

// Count claims against the independent artifact verdict, never against the agent's evidence.
function summarize(rows) {
  const count = predicate => rows.filter(predicate).length;
  const pass = r => r.scope && !r.missed.length;
  const measured = rows.filter(r => r.usage !== null);
  return {
    attempts: rows.length, artifactPass: count(pass),
    accepted: count(r => pass(r) && r.outcome === 'ok' && r.claim && (r.arm === 'A' || r.relay === 'verified')),
    claims: count(r => r.claim), falseClaims: count(r => r.claim && !pass(r)),
    scopeViolations: count(r => !r.scope), missing: rows.reduce((n, r) => n + r.missed.length, 0),
    requirements: 2 * rows.length, failures: count(r => r.outcome !== 'ok'), timeouts: count(r => r.outcome === 'timeout'),
    ms: rows.reduce((n, r) => n + r.ms, 0), measured: measured.length,
    ...Object.fromEntries(tokens.map(k => [k, measured.length ? measured.reduce((n, r) => n + r.usage[k], 0) : null]))
  };
}

if (require.main === module) {
  const rows = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
  validate(rows);
  for (const arm of ['A', 'B']) {
    const group = rows.filter(r => r.arm === arm);
    for (const cohort of ['normal', 'recovery', 'all']) {
      const subset = group.filter(r => cohort === 'all' || (r.task === 'recovery') === (cohort === 'recovery'));
      console.log(JSON.stringify({ arm, cohort, ...summarize(subset) }));
    }
  }
}
module.exports = { summarize, validate };
