'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { prepare, relay, schema } = require('../run.cjs');
const { digest } = require('../protocol.cjs');
const { guide, prompt, schedule, spec, tasks, tree } = require('./protocol.cjs');
const { validate } = require('./report.cjs');
const { inScope } = require('./grade.cjs');
const { mutations } = require('./mutations.cjs');

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'project-protocol-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('one of each task and condition per wave, each pairing occurs twice', () => {
  assert.equal(schedule.length, 18);
  for (let i = 1; i <= 6; i++) {
    const wave = schedule.filter(row => row.wave === i);
    assert.deepEqual(wave.map(row => row.arm).sort(), ['A', 'B', 'C']);
    assert.deepEqual(wave.map(row => row.task), tasks);
  }
  for (const task of tasks) {
    for (const arm of 'ABC') {
      assert.equal(schedule.filter(row => row.arm === arm && row.task === task).length, 2);
    }
  }
});

test('B gets project instructions and C freezes the exact shared request with real WorkRelay helpers', t => {
  const dir = temp(t);
  const work = path.join(dir, 'work');
  const request = spec('ini');
  prepare(work, { 'lib/ini.js': '', 'request.txt': request.request });
  const before = tree(work);
  const run = (name, args) => execFileSync(name, args, { cwd: work, encoding: 'utf8' });
  const flow = relay(dir, run, request);
  const criteria = flow.plan.criteria;
  assert.deepEqual(criteria.map(c => c.outcome), [...request.requirements, request.scope]);
  assert.deepEqual(schema(flow.plan).properties.checks.required, criteria.map(c => c.id));
  assert.ok(prompt('B').startsWith(prompt('A')) && prompt('B').endsWith(guide));
  assert.ok(prompt('C', flow.plan).endsWith(JSON.stringify(criteria)));
  const checks = Object.fromEntries(criteria.map(c => [c.id, { status: 'pass', observation: 'Fixture' }]));
  checks[criteria[3].id].status = 'fail';
  assert.equal(flow.record({ done: true, checks }, digest(before)), 'not_verified');
  assert.deepEqual(tree(work), before);
});

test('the scope check detects protected, deleted and extra files and rejects links', t => {
  const dir = temp(t);
  const before = { 'index.js': 'a', 'keep.txt': '' };
  const after = { ...before, 'index.js': 'b', 'test.cjs': 'c' };
  assert.ok(inScope(before, after, ['index.js']));
  for (const invalid of [{ ...after, extra: 'x' }, { 'index.js': '' }, { ...after, 'keep.txt': 'x' }]) {
    assert.equal(inScope(before, invalid, ['index.js']), false);
  }
  fs.symlinkSync('missing', path.join(dir, 'link'));
  assert.throws(() => tree(dir), /Unexpected entry/);
});

test('the published primary and secondary observations match the schedule and check IDs', async () => {
  const read = name => fs.readFileSync(path.join(__dirname, '../../../docs/benchmark', name + '.jsonl'), 'utf8')
    .trim().split('\n').map(line => JSON.parse(line));
  const rows = read('projects');
  const secondary = read('mutations');
  validate(rows);
  assert.equal(secondary.length, rows.length);
  for (const [i, row] of rows.entries()) {
    const { wave, task, arm, artifact } = row;
    // Build the check registry without running submitted code or needing the upstream packages.
    const ids = Object.keys(await spec(task).checks({ pkg: require.resolve('./protocol.cjs') }));
    assert.equal(ids.length, 10);
    assert.equal(ids.filter(id => id.startsWith('legacy-')).length, 2);
    assert.ok(row.missed.every(id => ids.includes(id)));
    const { results, ...identity } = secondary[i];
    assert.deepEqual(identity, { wave, task, arm, artifact });
    assert.deepEqual(Object.keys(results), mutations[task].map(([name]) => name));
    const eligible = row.scope && row.test && !row.missed.length;
    for (const [name, id] of mutations[task]) {
      assert.ok(ids.includes(id));
      assert.ok(eligible ? ['caught', 'survived', 'invalid', 'error'].includes(results[name]) :
        results[name] === 'excluded');
    }
  }
});
