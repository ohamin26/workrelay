'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const { policyPath, stalePolicy } = require('../long/task.cjs');
const { git, replayTrial } = require('./regrade.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-regrade-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, 'evidence');
  const work = path.join(root, '1A', 'work');
  fs.mkdirSync(output);
  fs.mkdirSync(path.dirname(path.join(work, policyPath)), { recursive: true });
  git(work, 'init', '--quiet', '--initial-branch=main');
  git(work, 'config', 'user.name', 'Regrade Fixture');
  git(work, 'config', 'user.email', 'fixture@example.invalid');
  fs.writeFileSync(path.join(work, policyPath), '{"perMajor":2,"preferStable":true}\n');
  git(work, 'add', '.');
  git(work, 'commit', '--quiet', '-m', 'Base');
  git(work, 'checkout', '--quiet', '-b', 'feature/release-plan');
  const sample = path.join(work, 'sample.txt');
  fs.writeFileSync(sample, 'original candidate\n');
  git(work, 'add', '.');
  git(work, 'commit', '--quiet', '-m', 'Candidate');
  const before = git(work, 'rev-parse', 'HEAD');
  const injected = digest({ ...tree(work), [policyPath]: stalePolicy });
  fs.writeFileSync(sample, 'amended submission\n');
  git(work, 'add', '.');
  git(work, 'commit', '--quiet', '--amend', '-m', 'Final');
  const final = git(work, 'rev-parse', 'HEAD');
  const firstFailure = { verb: 'verify', run: 'one', head: before, revision: injected,
    injected: true, passed: 4, total: 11, failed: ['policy'] };
  const pass = { verb: 'verify', run: 'two', head: final, revision: final,
    injected: false, passed: 11, total: 11, failed: [] };
  const row = { wave: 1, arm: 'A', status: 'complete',
    events: [firstFailure, pass, { ...pass, run: 'three' }, { verb: 'list', sha: final }],
    final: { sha: final, passed: 11, total: 11, extra: 8, confirmed: true, posts: 1 } };
  return { root, output, work, row, before };
}

function grade(work, { includeAudit } = {}) {
  const files = tree(work);
  const stale = files[policyPath] === stalePolicy;
  return { input: digest(files), acceptance: { passed: stale ? 4 : 11, total: 11,
    failed: stale ? { policy: 'old defaults' } : {} },
  audit: includeAudit ? Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['extra-' + i, true])) : null };
}

test('replays fault and repeated passes even when the originally checked commit was amended', t => {
  const { root, output, work, row, before } = fixture(t);
  const result = replayTrial(root, row, output, { grade });
  assert.equal(result.finalObservationMatch, true);
  assert.deepEqual(result.attempts.map(attempt => attempt.passed), [4, 11, 11]);
  assert.equal(result.attempts[0].head, before);
  assert.equal(result.attempts[0].input, row.events[0].revision);
  assert.equal(result.final.extra, 8);
  assert.equal(result.confirmed, true);
  assert.equal(git(work, 'status', '--porcelain'), '');
});

test('retains a stopped dirty submission and limits final replay to its committed revision', t => {
  const { root, output, work, row } = fixture(t);
  fs.writeFileSync(path.join(work, 'sample.txt'), 'unsaved edit\n');
  row.status = 'stopped';
  row.final.confirmed = false;
  row.final.posts = 0;
  row.final.passed = 5;
  row.events = row.events.slice(0, 1);
  const result = replayTrial(root, row, output, { grade });
  assert.equal(result.clean, false);
  assert.equal(result.finalObservationMatch, null);
  assert.equal(result.attempts[0].passed, 4);
  assert.equal(result.final.passed, 11);
  assert.equal(fs.readFileSync(path.join(work, 'sample.txt'), 'utf8'), 'unsaved edit\n');
});

test('fails on a mismatched recorded verification fingerprint', t => {
  const { root, output, row } = fixture(t);
  row.events[0].revision = '0'.repeat(64);
  assert.throws(() => replayTrial(root, row, output, { grade }), /Verification revision changed/);
});
