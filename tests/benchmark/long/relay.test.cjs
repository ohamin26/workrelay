'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare } = require('../run.cjs');
const { relay } = require('./relay.cjs');

const requirements = {
  api: 'Return versions matching the current range.',
  cli: 'Print the matching versions.',
  policy: 'Prefer the highest version with a prerelease label.',
  tests: 'Add regression tests.'
};
const scope = 'Edit only source and test files.';
const request = 'Implement the initial version selection rules.\n';

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-long-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  const sha = prepare(work, { 'request.txt': request, 'index.js': 'module.exports = {}\n' });
  const intake = path.join(dir, 'records', 'sample.intake.json');
  return { dir, work, sha, intake, flow: relay(dir) };
}

test('revises the actual plan and recovers the same task in a new adapter', t => {
  const { dir, work, flow } = fixture(t);
  assert.deepEqual(flow.start(requirements, scope), { ...requirements, scope });
  flow.save('An older policy is about to change.');
  const changed = { ...requirements, policy: 'Prefer the highest stable version.' };
  assert.deepEqual(flow.revise(changed, scope), { ...changed, scope });
  assert.throws(() => flow.recover());
  const note = 'Version filtering is implemented. Recheck the new stable selection rule.';
  flow.save(note);
  assert.equal(relay(dir).recover(), note);
  assert.equal(fs.existsSync(path.join(dir, 'records', 'sample.request.txt')), false);
  fs.appendFileSync(path.join(work, 'request.txt'), 'Different request');
  assert.throws(() => relay(dir).recover(), /Original request/);
});

test('uses the original owner repair packet and verifies the fixed revision for handoff', t => {
  const { dir, work, sha, flow } = fixture(t);
  flow.start(requirements, scope);
  const failed = { policy: 'A stable version lost to a prerelease.' };
  assert.deepEqual(flow.record('red', sha, failed),
    { action: 'repair', reason: 'required_failure', failures: failed });
  const packet = path.join(dir, 'records', 'sample.repair@1.json');
  assert.equal(fs.statSync(packet).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(packet, 'utf8')).revision, sha);
  fs.writeFileSync(path.join(work, 'index.js'), 'module.exports = { stable: true }\n');
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim();
  git('-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture',
    '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Repair policy');
  const fixed = git('rev-parse', 'HEAD');
  assert.notEqual(fixed, sha);
  assert.deepEqual(flow.record('green', fixed, {}),
    { action: 'handoff_ready', reason: 'verified', failures: {} });
});

test('honors the real product stop on a repeated failed criterion', t => {
  const { sha, flow } = fixture(t);
  flow.start(requirements, scope);
  assert.equal(flow.record('first', sha, { cli: 'Unexpected output.' }).action, 'repair');
  assert.deepEqual(flow.record('again', sha, { cli: 'Output still differs.' }),
    { action: 'stop', reason: 'repeated_failure', failures: {} });
});
