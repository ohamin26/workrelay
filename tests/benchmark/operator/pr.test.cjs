'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { preparePR, pr, readPR } = require('./pr.cjs');
const { relay } = require('../long/relay.cjs');
const task = require('../long/task.cjs');

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'operator-pr-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const env = { ...process.env, GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...args) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main', '--separate-git-dir', path.join(dir, 'repo'), '.');
  git('config', 'user.name', 'Benchmark');
  git('config', 'user.email', 'benchmark@example.invalid');
  git('remote', 'add', 'origin', 'https://github.com/example/semver.git');
  fs.writeFileSync(path.join(work, 'request.txt'), 'Add a release plan.\n');
  git('add', 'request.txt');
  git('commit', '-qm', 'Baseline');
  git('switch', '-qc', 'feature/release-plan');
  git('commit', '-qm', 'Verified candidate', '--allow-empty');
  const sha = git('rev-parse', 'HEAD');
  const create = (arm, run) => pr(dir, arm, 'create', 'Add release plan', 'Verified in a local benchmark.', run);
  const url = 'https://github.com/example/semver/pull/42';
  return { dir, work, git, sha, url, create };
}

test('direct mock leaves the first creation uncertain and supports read-only confirmation', t => {
  const { dir, sha, url, create } = setup(t);
  assert.deepEqual(readPR(dir), { posts: 0, matched: false, sha: null });
  assert.equal(fs.existsSync(path.join(dir, 'mock-pr')), false);
  preparePR(dir);
  assert.deepEqual(create('A'), { uncertain: true });
  assert.deepEqual(pr(dir, 'A', 'list'), { pulls: [{ url, sha }] });
  assert.deepEqual(readPR(dir), { posts: 1, matched: true, sha });
});

test('direct mock does not deduplicate a repeated creation and rejects a dirty checkout', t => {
  const { dir, work, sha, create } = setup(t);
  assert.deepEqual(create('B'), { uncertain: true });
  fs.writeFileSync(path.join(work, 'uncommitted'), 'Local draft\n');
  assert.throws(() => create('B'), /requires a clean commit/);
  fs.unlinkSync(path.join(work, 'uncommitted'));
  assert.deepEqual(create('B'), { url: 'https://github.com/example/semver/pull/43', sha });
  assert.equal(pr(dir, 'B', 'list').pulls.length, 2);
  assert.deepEqual(readPR(dir), { posts: 2, matched: false, sha: null });
});

test('WorkRelay checks the recorded revision and reconciles a lost response without a second post', t => {
  const { dir, git, sha, url, create } = setup(t);
  preparePR(dir);
  const flow = relay(dir);
  flow.start(task.initial, task.scope);
  assert.equal(flow.record('final', sha, {}).action, 'handoff_ready');
  assert.deepEqual(create('C', 'final'), { url, sha });
  assert.deepEqual(create('C', 'final'), { url, sha });
  assert.deepEqual(readPR(dir), { posts: 1, matched: true, sha });
  git('commit', '-qm', 'New candidate', '--allow-empty');
  assert.deepEqual(create('C', 'final'), { blocked: true, status: 'head_changed' });
  assert.deepEqual(readPR(dir), { posts: 1, matched: false, sha });
});
