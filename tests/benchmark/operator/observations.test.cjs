'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { validate, summarize } = require('./report.cjs');

function data(name) {
  return fs.readFileSync(path.resolve(__dirname, '../../../docs/benchmark/' + name + '.jsonl'), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line));
}

test('retain all three observations from the incompatible grading environments separately', () => {
  const pilot = data('operator-pilot');
  assert.deepEqual(pilot.map(r => r.arm), ['A', 'B', 'C']);
  assert.deepEqual(pilot.map(r => r.status), ['stopped', 'complete', 'stopped']);
  for (const row of pilot) {
    const last = row.events.findLast(e => e.verb === 'verify');
    assert.equal(last.revision, row.final.sha);
    assert.equal(last.passed, row.arm === 'B' ? 11 : 9);
    assert.equal(row.final.passed, 11);
  }
});

test('operator actions and observed delivery agree with the measured trials', () => {
  const rows = validate(data('operator'));
  for (const row of rows) {
    const { turns, events, final } = row;
    assert.deepEqual(turns.slice(0, 3).map(t => t.action), ['start', 'change', 'resume']);
    assert.equal(turns[1].status, 'interrupted');
    assert.equal(turns.filter(t => t.status === 'interrupted').length, 1);
    const checks = events.filter(e => e.verb === 'verify');
    assert.ok(checks[0].injected && checks[0].failed.includes('policy'));
    assert.equal(checks.filter(c => c.injected).length, 1);
    if (row.arm !== 'C') {
      assert.ok(events.every(e => ['verify', 'list', 'create'].includes(e.verb)));
      assert.ok(checks.every(c => c.action === null));
    } else {
      assert.deepEqual(events.filter(e => !['list', 'create', 'verify'].includes(e.verb)).map(e => e.verb),
        ['intake', 'revise', 'save', 'recover']);
      assert.equal(checks[0].action, 'repair');
    }
    if (row.status !== 'complete') continue;
    assert.equal(checks.at(-1).passed, 11);
    assert.equal(checks.at(-1).revision, final.sha);
    const create = events.findIndex(e => e.verb === 'create');
    assert.ok(create > events.indexOf(checks.at(-1)));
    if (row.arm === 'C') assert.equal(checks.at(-1).action, 'handoff_ready');
    else assert.equal(events[create].uncertain, true);
    assert.ok(events.slice(create).some(e => e.sha === final.sha));
  }
  const all = summarize(rows);
  assert.equal(all.missingUsageTurns, 0);
  assert.equal(all.elapsedMs, all.queueMs + all.operatorMs + all.machineMs);
});
