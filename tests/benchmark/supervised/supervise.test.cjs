'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare } = require('../run.cjs');
const { relay } = require('../long/relay.cjs');
const task = require('../long/task.cjs');
const { appendEvent, events, invoke, revision } = require('../operator/desk.cjs');
const { inspect } = require('../operator/run.cjs');
const { summarize } = require('../operator/report.cjs');
const { supervise } = require('./supervise.cjs');

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'supervised-benchmark-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const work = path.join(dir, 'work');
  prepare(work, { 'request.txt': 'Plan releases.\n' });
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim();
  git('switch', '-q', '-c', 'feature/release-plan');
  git('remote', 'add', 'origin', 'https://github.com/example/semver.git');
  const flow = relay(dir);
  flow.start(task.initial, task.scope);
  fs.writeFileSync(path.join(dir, 'change.txt'), 'Include two candidates.\n');
  flow.revise(task.revised, task.scope, 79);
  flow.save('Restore the checkout from this test checkpoint.');
  return { dir, flow };
}

const usage = { inputTokens: 100, cachedInputTokens: 21, outputTokens: 10 };
const response = message => ({ message, status: 'completed', commands: 1, responses: 1, usage });
const ids = ['profile-1', 'api', 'cli', 'policy', 'tests', 'scope'];

test('actual Ruby bridge recovers once, repairs once and opens one matching PR', async t => {
  const { dir, flow } = fixture(t);
  const turns = [], prompts = [];
  let opens = 0, verifications = 0;
  const summary = await supervise(dir, {
    open: async () => { opens++; },
    turn: async prompt => {
      prompts.push(prompt);
      if (prompts.length === 1) {
        assert.match(prompt, /desk\.cjs recover/);
        assert.match(flow.recover(), /Restore the checkout/);
      } else if (prompts.length === 2) {
        assert.match(prompt, /"id":"policy"/);
      } else {
        assert.match(prompt, /desk\.cjs create/);
        const pr = invoke(dir, 'C', 'create', 'Sample PR', 'Includes verification evidence.');
        assert.match(pr.url, /example\/semver\/pull\//);
      }
      return response('WORKRELAY_DONE');
    },
    append: turn => turns.push(turn)
  }, {
    verify: (dir, run) => {
      const fail = ++verifications === 1;
      const sha = revision(dir);
      const checks = ids.map(id => ({ id, status: fail && id === 'policy' ? 'fail' : 'pass', evidence: 'Fixture check' }));
      appendEvent(dir, { verb: 'verify', run, revision: sha, passed: fail ? 4 : 11, total: 11 });
      return { revision: sha, checks };
    }
  });
  assert.equal(summary.state, 'verified');
  assert.equal(summary.restarts, 1);
  assert.equal(summary.repairs, 1);
  assert.equal(summary.notice, null);
  assert.equal(opens, 1);
  assert.equal(verifications, 2);
  assert.ok(inspect(dir).confirmed);
  assert.deepEqual(turns.map(turn => turn.action), ['auto-resume', 'auto-repair', 'auto-handoff', 'auto-verify']);
  for (const turn of turns) {
    assert.equal(turn.operatorMs, 0);
    assert.equal(turn.queueMs, 0);
  }
  const reported = summarize([{ status: 'complete', turns, final: null }]);
  assert.equal(reported.interventions, 0);
  assert.equal(reported.turns, 3);
  assert.equal(reported.totalTokens, 330);
  assert.equal(reported.missingUsageTurns, 0);
  assert.equal(events(dir).find(event => event.verb === 'verification-bound').run, summary.run);
});

test('operator decision stops automatic verification and PR creation', async t => {
  const { dir } = fixture(t);
  const turns = [];
  const summary = await supervise(dir, {
    open: async () => {},
    turn: async () => response('WORKRELAY_NEEDS_INPUT'),
    append: turn => turns.push(turn)
  }, {
    verify: () => assert.fail('No verification should run')
  });
  assert.equal(summary.state, 'needs_input');
  assert.equal(summary.notice.reason, 'needs_input');
  assert.equal(inspect(dir).posts, 0);
  assert.deepEqual(turns.map(turn => turn.action), ['auto-resume', 'auto-verify']);
});
