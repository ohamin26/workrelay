'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildBridge } = require('./bridge.cjs');
const { setup } = require('../benchmark/long/run.cjs');
const task = require('../benchmark/long/task.cjs');
const { change } = require('../benchmark/operator/scenario.cjs');
const { preparePR, readPR } = require('../benchmark/operator/pr.cjs');
const { appendEvent, events, observe } = require('../benchmark/operator/desk.cjs');
const { managedRequest, optimized } = require('../benchmark/efficient/run.cjs');

const cli = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const ids = ['profile-1', 'api', 'cli', 'policy', 'tests', 'scope'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('TypeScript qualification bridge uses the sealed managed task for live feedback, recheck and mock handoff', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-qualification-bridge-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bridge = await buildBridge(path.join(root, 'bridge', 'workrelay-bridge.cjs'));
  const dir = path.join(root, 'trial');
  fs.mkdirSync(dir, { mode: 0o700 });
  const { work, git } = setup(dir, 'C');
  git('remote', 'add', 'origin', 'https://github.com/example/semver.git');
  preparePR(dir, true, cli);
  managedRequest(dir, 'start', '', 112, cli);
  change(dir);
  managedRequest(dir, 'change', '', 112, cli);
  const policy = path.join(work, task.policyPath);
  fs.writeFileSync(policy, '{"release":"approved"}\n');
  git('add', '--', task.policyPath);
  git('commit', '-qm', 'Fixture policy');
  const head = git('rev-parse', 'HEAD');
  const recorded = name => fs.readFileSync(path.join(dir, 'records', 'sample.' + name), 'utf8');
  const sealed = name => JSON.parse(recorded(name));
  const turns = [], validation = [];
  let turnsCalled = 0;
  const summary = await optimized(dir, {
    open: async live => assert.equal(live, true),
    close: async () => {},
    turn: async (prompt, verify, action) => {
      turnsCalled++;
      assert.equal(action, 'auto-resume');
      assert.match(prompt, /previous session closed during readiness/i);
      assert.equal(sealed('supervision.json').provider, 'codex');
      const feedback = JSON.parse(await verify());
      assert.equal(feedback.action, 'repair');
      assert.deepEqual(feedback.failures.map(row => row.id), ['policy']);
      assert.equal(fs.readFileSync(policy, 'utf8'), task.stalePolicy);
      git('restore', '--', task.policyPath);
      return { status: 'completed', message: 'WORKRELAY_DONE', commands: 0, responses: 0, usage: null };
    },
    append: turn => turns.push(turn),
  }, {
    verify: (base, run, _fields, provisional, { prepared }) => {
      assert.equal(base, dir);
      const journal = sealed('journal.json');
      const action = journal.actions.find(entry => entry.id === run);
      assert.equal(action.kind, 'verify');
      assert.ok(action.attempt.id);
      assert.equal(action.attempt.result, null);
      const result = observe(base, () => ({
        failed: provisional ? { policy: 'Injected fixture policy does not match the approved policy.' } : {},
        passed: provisional ? 10 : 11,
        total: 11,
      }), { kind: provisional ? 'snapshot' : 'final', prepared });
      assert.equal(action.target.revision, result.revision);
      const checks = ids.map(id => ({
        id, status: Object.hasOwn(result.failed, id) ? 'fail' : 'pass', evidence: result.failed[id] ?? 'Fixture check passed.',
      }));
      validation.push({ run, attempt: action.attempt.id, provisional, revision: result.revision });
      appendEvent(base, { verb: 'verify', run, revision: result.revision, passed: result.passed, total: result.total });
      return { revision: result.revision, head: result.head, checks };
    },
  }, { bridge, cli, liveVerification: true, guidance: 'causes,minimal,diagnostics' });
  assert.equal(summary.state, 'verified', fs.readFileSync(path.join(dir, 'supervision.stderr'), 'utf8'));
  assert.equal(summary.restarts, 1);
  assert.equal(summary.repairs, 1);
  assert.equal(summary.reverifiedCommit, head);
  assert.equal(turnsCalled, 1);
  assert.deepEqual(turns.map(row => row.action), ['auto-resume', 'auto-verify']);
  assert.deepEqual(validation.map(row => row.provisional), [true, false]);
  assert.equal(validation[0].revision.length, 64);
  assert.equal(validation[1].revision, head);
  assert.equal(validation[1].run, summary.run);
  assert.deepEqual(readPR(dir), { posts: 1, matched: true, sha: head });
  assert.ok(events(dir).some(event => event.verb === 'live-feedback' && event.action === 'repair'));
  for (const { run, attempt } of validation) {
    const observation = sealed(run + '.observation.json');
    assert.equal(observation.attempt, attempt);
    assert.equal(observation.digest, hash(recorded(run + '.verification.json')));
  }
  const journal = sealed('journal.json');
  assert.equal(journal.guardSha256, hash(recorded('intake.json')));
  assert.equal(hash(journal.intake), sealed('intake.json').intakeSha256);
  assert.equal(journal.actions.filter(action => action.kind === 'verify').length, 2);
});
