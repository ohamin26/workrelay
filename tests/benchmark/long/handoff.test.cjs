'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const { handoff } = require('./handoff.cjs');

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'long-handoff-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  const records = path.join(dir, 'records');
  fs.mkdirSync(work);
  fs.mkdirSync(records, { mode: 0o700 });
  const env = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: ''
  };
  function command(name, ...args) {
    return execFileSync(name, args, { cwd: work, env, encoding: 'utf8' }).trim();
  }
  const git = (...args) => command('git', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args);
  git('init', '-q', '-b', 'main', '--template=');
  git('config', 'user.name', 'Benchmark');
  git('config', 'user.email', 'benchmark@example.invalid');
  fs.writeFileSync(path.join(work, 'request.txt'), 'Add a release plan.\n');
  git('add', 'request.txt');
  git('commit', '-qm', 'Baseline');
  git('switch', '-qc', 'feature/release-plan');
  fs.writeFileSync(path.join(work, 'plan.txt'), 'Plan implementation\n');
  git('add', 'plan.txt');
  git('commit', '-qm', 'Implement plan');
  const sha = git('rev-parse', 'HEAD');
  const send = (arm, run, submit) => handoff(dir, arm, run, sha, submit, 'Deliver release plan', 'Verified in a local benchmark.');
  const runtime = path.resolve(__dirname, '../../../.candidate/common/workrelay.cjs');
  const clock = path.resolve(__dirname, '../../verification/guard.cjs');
  const relay = (name, ...args) => JSON.parse(command(process.execPath, runtime, name, ...args));
  function write(file, payload) {
    const out = path.join(dir, file);
    fs.writeFileSync(out, JSON.stringify(payload), { mode: 0o600 });
    return out;
  }
  function intake() {
    const profile = write('profile.json', {
      schemaVersion: 1, id: 'benchmark', version: '1.0.0', sources: ['file'],
      workspace: { mode: 'directory', path: work }, recordsDir: records,
      roles: { implementer: 'native', verifier: 'native' },
      verification: [{ method: 'Read plan', outcome: 'Plan meets the request' }]
    });
    const receipt = path.join(records, 'sample.intake.json');
    relay('intake', '--profile', profile, '--task', 'sample', '--file', 'request.txt', '--record',
      '--target', 'example/semver', '--base', 'main');
    relay('route', '--intake', receipt);
    const plan = relay('verify', 'plan', '--intake', receipt, '--criteria', write('criteria.json', [
      { id: 'scope', kind: 'scope', required: true, method: 'Compare files', outcome: 'Only planned changes' }
    ]));
    let epoch = 1796688000;
    return (run, failure) => {
      const evidence = write('result.json', {
        planSha256: plan.planSha256, revision: sha,
        state: failure ? 'blocked' : 'completed', nextAction: failure ? 'Fix the failure' : '',
        checks: [
          { id: 'profile-1', status: failure ? 'fail' : 'pass', evidence: 'Observed behavior' },
          { id: 'scope', status: 'pass', evidence: 'Compared files' }
        ]
      });
      execFileSync(process.execPath, ['--require', clock, runtime, 'verify', 'record',
        '--intake', receipt, '--run', run, '--results', evidence], {
        cwd: work, env: { ...env, WORKRELAY_TEST_VERIFICATION_EPOCH: String(epoch++) }
      });
    };
  }
  return { send, intake };
}

const accepted = { posts: 1, matched: true, blocked: false, reused: true };
const blocked = { posts: 0, matched: false, blocked: true, reused: false };

test('direct handoff publishes to the isolated fixture once and reuses the same PR', t => {
  const { send } = setup(t);
  assert.deepEqual(send('A', 'passed', true), accepted);
  assert.deepEqual(send('B', 'passed', false), blocked);
});

test('WorkRelay rejects a stale pass at the same SHA and hands off a fresh pass once', t => {
  const { send, intake } = setup(t);
  const verify = intake();
  verify('old-pass', false);
  verify('new-failure', true);
  assert.deepEqual(send('C', 'old-pass', true), blocked);
  verify('fresh-pass', false);
  assert.deepEqual(send('C', 'fresh-pass', true), accepted);
});
