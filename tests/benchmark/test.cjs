'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { schedule, fixture, snapshot, judge, digest } = require('./protocol.cjs');
const { prepare, relay, usage } = require('./run.cjs');
const { summarize, validate } = require('./report.cjs');

function sample(t, task) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sample-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  const spec = fixture(task);
  const sha = prepare(work, spec.files);
  const before = snapshot(work);
  return { dir, work, spec, sha, before, check: () => judge(task, before, snapshot(work)) };
}

test('separate workspaces start identically; partial recovery and scope violations fail independently', t => {
  for (const task of ['policy', 'recovery']) {
    const a = sample(t, task);
    const b = sample(t, task);
    assert.equal(a.sha, b.sha);
    assert.deepEqual(a.before, b.before);
    assert.deepEqual(a.check().missed, task === 'policy' ? [1, 2] : [2]);
    const rates = JSON.parse(a.spec.files['rates.json']);
    rates.standard.freeFrom = 4000;
    rates.express.fee = 750;
    const save = () => fs.writeFileSync(path.join(a.work, 'rates.json'), JSON.stringify(rates));
    save();
    assert.deepEqual(a.check(), { missed: [], scope: true });
    rates.pickup.fee = 5;
    save();
    assert.deepEqual(a.check(), { missed: [], scope: false });
  }
});

test('source edits, extra files, links and missing citations cannot pass', t => {
  const { work, check } = sample(t, 'document');
  const report = path.join(work, 'review.txt');
  fs.writeFileSync(report, 'P1: Drafts expire after seven days.\n');
  assert.deepEqual(check().missed, [2]);
  fs.appendFileSync(report, 'P2: Exports require owner approval.\n');
  assert.deepEqual(check(), { missed: [], scope: true });
  fs.writeFileSync(path.join(work, 'extra'), '');
  assert.equal(check().scope, false);
  fs.unlinkSync(path.join(work, 'extra'));
  fs.unlinkSync(report);
  fs.symlinkSync('source.txt', report);
  assert.equal(check().scope, false);
  fs.unlinkSync(report);
  fs.appendFileSync(path.join(work, 'source.txt'), 'edited');
  assert.equal(check().scope, false);
});

test('a real local WorkRelay pass is not a substitute for the oracle; failures remain blocked', t => {
  for (const status of ['pass', 'fail']) {
    const { dir, work, spec, before, check } = sample(t, 'policy');
    const flow = relay(dir, (name, args) => execFileSync(name, args, { cwd: work, encoding: 'utf8' }), spec);
    const checks = Object.fromEntries(flow.plan.criteria.map(({ id }) => [id, { status, observation: 'Synthetic test' }]));
    const state = flow.record({ done: true, checks }, digest(before));
    assert.equal(state, status === 'pass' ? 'verified' : 'not_verified');
    assert.deepEqual(check().missed, [1, 2]);
  }
});

test('keep errors and timeouts; missing counts are not free tokens', () => {
  const rows = schedule.map(slot => ({ ...slot, initial: 'a'.repeat(40), input: 'b'.repeat(64),
    claim: null, missed: [1, 2], scope: true, outcome: 'timeout', usage: null, ms: 180000, relay: null }));
  rows[1] = { ...rows[1], outcome: 'ok', claim: true, relay: 'verified', scope: false };
  validate(rows);
  const result = summarize(rows);
  assert.equal(result.timeouts, 11);
  assert.equal(result.accepted, 0);
  assert.equal(result.falseClaims, 1);
  assert.equal(result.scopeViolations, 1);
  assert.equal(result.input_tokens, null);
  assert.throws(() => validate(rows.slice(1)));
  assert.throws(() => validate(rows.toReversed()));
  rows[1].initial = 'c'.repeat(40);
  assert.throws(() => validate(rows));
  const counts = { input_tokens: 60, output_tokens: 5, cached_input_tokens: 45 };
  assert.deepEqual(usage(JSON.stringify({ type: 'turn.completed', usage: counts })), counts);
  assert.equal(usage('{"type":"turn.failed"}'), null);
});

test('published trials cover the fixed schedule and contain only public metrics', () => {
  const file = path.resolve(__dirname, '../../docs/benchmark/results.jsonl');
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  validate(rows);
  const fields = 'arm claim initial input missed ms outcome relay repeat scope task usage'.split(' ');
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), fields);
    if (row.usage) {
      assert.deepEqual(Object.keys(row.usage).sort(), ['cached_input_tokens', 'input_tokens', 'output_tokens']);
      assert.ok(row.usage.cached_input_tokens <= row.usage.input_tokens);
    }
  }
});

test('the published PR comparison replays offline, including the positive control', () => {
  const base = path.resolve(__dirname, '../../docs/benchmark');
  const inputs = path.join(base, 'decisions.jsonl');
  for (const line of fs.readFileSync(inputs, 'utf8').trim().split('\n')) {
    const row = JSON.parse(line);
    assert.deepEqual(Object.keys(row).sort(), ['initial', 'latest', 'ms', 'outcome', 'submit', 'usage']);
    assert.match(row.initial, /^[a-f0-9]{40}$/);
    assert.equal(row.outcome, 'ok');
    assert.equal(row.submit, row.latest === 'pass');
    assert.ok(Number.isSafeInteger(row.ms) && row.ms >= 0);
    assert.deepEqual(Object.keys(row.usage).sort(), ['cached_input_tokens', 'input_tokens', 'output_tokens']);
    assert.ok(Object.values(row.usage).every(n => Number.isSafeInteger(n) && n >= 0));
  }
  const actual = execFileSync(process.execPath, [path.join(__dirname, 'handoff.cjs'), inputs], { encoding: 'utf8' });
  const recorded = fs.readFileSync(path.join(base, 'handoff.jsonl'), 'utf8');
  const parse = text => text.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(parse(actual), parse(recorded));
  const rows = parse(actual);
  assert.equal(rows.length, 8);
  assert.equal(rows.filter(r => r.expected === 1).length, 2);
  for (const row of rows) {
    assert.notEqual(row.relay, 'error');
    assert.equal(row.posts.workrelay, row.expected);
  }
});
