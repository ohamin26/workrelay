'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { managed, managedRequest, optimized } = require('../benchmark/efficient/run.cjs');
const { relay } = require('../benchmark/long/relay.cjs');
const task = require('../benchmark/long/task.cjs');
const { preparePR, pr, readPR } = require('../benchmark/operator/pr.cjs');
const { change } = require('../benchmark/operator/scenario.cjs');

const bundle = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const url = 'https://github.com/example/semver/pull/42';

function trial(t, cli) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-qualified-relay-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'trial');
  fs.mkdirSync(dir, { mode: 0o700 });
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd: work, encoding: 'utf8',
    env: { ...process.env, GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
  git('init', '-q', '-b', 'main', '--object-format=sha1');
  fs.writeFileSync(path.join(work, 'request.txt'), [...Object.values(task.initial), task.scope].join('\n') + '\n');
  git('add', 'request.txt');
  git('commit', '-qm', 'Baseline');
  git('switch', '-qc', 'feature/release-plan');
  git('commit', '-qm', 'Verified candidate', '--allow-empty');
  git('remote', 'add', 'origin', 'https://github.com/example/semver.git');
  preparePR(dir, true, cli);
  return { dir, work, git, root, sha: git('rev-parse', 'HEAD') };
}

for (const [runtime, cli] of [['Node default', null], ['Node explicit', bundle]]) {
  test(runtime + ' direct relay rechecks independently and reuses one mock PR', t => {
    const { dir, work, sha } = trial(t, cli);
    const local = relay(dir, { cli });
    assert.deepEqual(local.start(task.initial, task.scope), { ...task.initial, scope: task.scope });
    assert.deepEqual(local.revise(task.revised, task.scope, 79), { ...task.revised, scope: task.scope });
    local.save('The approved inputs are ready.');
    assert.equal(local.recover(), 'The approved inputs are ready.');
    const failed = { policy: 'The first pass caught the stale policy.' };
    const observation = local.record('first-check', sha, failed);
    assert.equal(observation.action, 'repair');
    assert.deepEqual(observation.failures, failed);
    const repairs = fs.readdirSync(path.join(dir, 'records')).filter(name => name.includes('.repair@'));
    assert.equal(repairs.length, 1);
    assert.equal(local.record('final-check', sha, {}).action, 'handoff_ready');

    const create = run => pr(dir, 'C', 'create', 'Add release planning', 'Reviewed fixture only.', run, false, cli);
    assert.equal(create('first-check').blocked, true);
    assert.deepEqual(readPR(dir), { posts: 0, matched: false, sha: null });
    assert.deepEqual(create('final-check'), { url, sha });
    assert.deepEqual(create('final-check'), { url, sha });
    assert.deepEqual(pr(dir, 'C', 'list', undefined, undefined, undefined, false, cli), { pulls: [{ url, sha }] });
    assert.deepEqual(readPR(dir), { posts: 1, matched: true, sha });
    assert.equal(fs.existsSync(path.join(dir, 'mock-pr')), false);
    const original = path.join(work, 'request.txt');
    const text = fs.readFileSync(original);
    fs.writeFileSync(original, Buffer.concat([text, Buffer.from('\n')]));
    assert.throws(() => local.recover());
  });

  test(runtime + ' managed intake and checkpoint use the same approved inputs as #114', t => {
    const { dir } = trial(t, cli);
    const first = managedRequest(dir, 'start', '', 112, cli);
    assert.match(first, /Implement work\/request\.txt/);
    change(dir);
    const revised = managedRequest(dir, 'change', '', 112, cli);
    assert.match(revised, /node readiness\.cjs/);
    managed.checkpoint.call({ cli }, dir);
    assert.match(relay(dir, { managed: true, cli }).recover(), /Interrupted during readiness/);
    const events = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(events.map(row => row.verb), ['intake', 'revise', 'save']);
  });
}

test('candidate qualification rejects participant executables and missing supervisor bridges', t => {
  const { dir, root } = trial(t, null);
  const local = path.join(dir, 'candidate.cjs');
  fs.writeFileSync(local, '', { mode: 0o600 });
  assert.throws(() => relay(dir, { cli: local }), /outside the participant directory/);
  assert.throws(() => preparePR(dir, true, 'candidate.cjs'), /absolute candidate bundle path/);
  const link = path.join(root, 'candidate-link.cjs');
  fs.symlinkSync(bundle, link);
  assert.throws(() => preparePR(dir, true, link), /trusted candidate/);
  assert.throws(() => optimized(dir, null, null, { cli: bundle, liveVerification: true }), /own supervisor bridge/);
});
