'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { prepare } = require('../run.cjs');
const task = require('../long/task.cjs');
const { change } = require('../operator/scenario.cjs');
const { appendEvent, events, revision } = require('../operator/desk.cjs');
const { inspect } = require('../operator/run.cjs');
const { preparePR } = require('../operator/pr.cjs');
const { summarize } = require('../operator/report.cjs');
const { managedRequest, optimized } = require('./run.cjs');

function setup(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-managed-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'trial');
  fs.mkdirSync(dir);
  const work = path.join(dir, 'work');
  prepare(work, { 'request.txt': [...Object.values(task.initial), task.scope].join('\n') + '\n' });
  const git = (...args) => execFileSync('git', args, { cwd: work });
  git('switch', '-q', '-c', 'feature/release-plan');
  git('remote', 'add', 'origin', 'https://github.com/example/semver.git');
  preparePR(dir, true);
  fs.mkdirSync(path.join(dir, 'mock-pr'));
  fs.writeFileSync(path.join(dir, 'mock-pr', 'gh'), '#!/bin/sh\nexit 91\n', { mode: 0o700 });
  assert.ok(managedRequest(dir, 'start').includes(task.initial.api));
  change(dir);
  return dir;
}

test('a change that differs from the operator approval is refused before revising', t => {
  const dir = setup(t);
  fs.appendFileSync(path.join(dir, 'change.txt'), 'Extra unapproved work.');
  assert.throws(() => managedRequest(dir, 'change'));
  assert.deepEqual(events(dir), [{ verb: 'intake' }]);
});

test('the optimized live intake refers to the same approved requirement files', t => {
  const dir = setup(t);
  const prompt = managedRequest(dir, 'change', '', 112);
  assert.match(prompt, /requirements in change\.txt/);
  assert.match(prompt, /run exactly cd work && node readiness\.cjs/);
  assert.ok(!prompt.includes(task.revised.policy));
  assert.ok(fs.readFileSync(path.join(dir, 'change.txt'), 'utf8').includes(task.revised.policy));
  assert.deepEqual(events(dir).map(event => event.verb), ['intake', 'revise']);
});

test('real host management and verified direct handoff retain all checks and only two post-interruption model turns', async t => {
  const dir = setup(t);
  assert.ok(managedRequest(dir, 'change').includes(task.revised.policy));
  const turns = [], prompts = [];
  const ids = ['profile-1', 'api', 'cli', 'policy', 'tests', 'scope'];
  let validations = 0;
  const result = await optimized(dir, {
    open: async () => {},
    turn: async prompt => {
      prompts.push(prompt);
      return { message: 'WORKRELAY_DONE', status: 'completed', commands: 1, responses: 1,
        usage: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 } };
    },
    append: row => turns.push(row)
  }, {
    prepareObservation: () => ({}),
    verify: (dir, run) => {
      const fail = ++validations === 1;
      const sha = revision(dir);
      const checks = ids.map(id => ({ id, status: fail && id === 'policy' ? 'fail' : 'pass', evidence: 'Fixture result' }));
      appendEvent(dir, { verb: 'verify', run, revision: sha, passed: fail ? 4 : 11, total: 11 });
      return { revision: sha, head: sha, checks };
    }
  });
  assert.equal(result.state, 'verified');
  assert.equal(validations, 2);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].includes(task.revised.policy));
  assert.match(prompts[0], /Interrupted during readiness/);
  const packet = JSON.parse(prompts[1].split('\n')[1]);
  assert.deepEqual(packet.criteria.map(item => item.id), ids);
  assert.equal(packet.criteria.find(item => item.id === 'policy').outcome, task.revised.policy);
  assert.deepEqual(packet.failures, [{ id: 'policy', status: 'fail', evidence: 'Fixture result' }]);
  assert.equal(prompts[1].split(task.revised.policy).length, 2);
  assert.deepEqual(turns.map(t => t.action), ['auto-resume', 'auto-repair', 'auto-verify']);
  const s = summarize([{ status: 'complete', turns, final: null }]);
  assert.equal(s.interventions, 0);
  assert.equal(s.totalTokens, 220);
  assert.equal(s.missingUsageTurns, 0);
  const final = inspect(dir);
  assert.ok(final.confirmed && final.posts === 1);
  assert.equal(events(dir).at(-1).sha, final.sha);
});

for (const scenario of ['repair', 'provisional', 'invalid', 'extra prose', 'changed requirements file']) {
  test('in-turn ' + scenario + ' preserves the separate final gate', async t => {
    const dir = setup(t);
    managedRequest(dir, 'change', '', 112);
    if (scenario === 'changed requirements file') {
      fs.appendFileSync(path.join(dir, 'change.txt'), 'Unapproved guidance.');
    }
    const original = revision(dir);
    const injected = path.join(dir, 'work', 'temporary-defect.txt');
    fs.writeFileSync(path.join(dir, 'time-repairs'), '');
    const phases = [];
    const turns = [];
    const result = await optimized(dir, {
      open: async live => assert.equal(live, true),
      close: async () => phases.push('close'),
      turn: async (prompt, check) => {
        assert.match(prompt, /workrelay_verify/);
        assert.equal(prompt.match(/WORKRELAY_DONE/g)?.length, 1);
        if (scenario === 'changed requirements file') {
          assert.ok(prompt.includes(task.revised.policy));
          assert.ok(!prompt.includes('Unapproved guidance.'));
        } else {
          assert.match(prompt, /Read the approved requirements in change\.txt/);
          assert.ok(!prompt.includes(task.revised.policy));
        }
        phases.push('turn');
        const feedback = JSON.parse(await check());
        assert.equal(feedback.action, ['extra prose', 'changed requirements file'].includes(scenario) ? 'provisional' : scenario);
        assert.equal(feedback.notes, undefined);
        assert.equal(feedback.criteria, undefined);
        if (scenario === 'repair') {
          assert.deepEqual(feedback.failures.map(row => row.id), ['policy', 'tests']);
          assert.ok(feedback.guidance.minimal);
          assert.equal(feedback.regression.classification, 'detected_regression');
          assert.match(feedback.recheck, /without creating a commit/);
          fs.unlinkSync(injected);
        }
        phases.push('feedback');
        const message = scenario === 'extra prose' ? 'Summary of the changes\nWORKRELAY_DONE' : 'WORKRELAY_DONE';
        return { message, status: 'completed', commands: 1, responses: 1,
          usage: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 } };
      },
      append: row => turns.push(row)
    }, {
      prepareObservation: (_dir, { kind }) => {
        if (kind === 'snapshot' && scenario === 'repair') fs.writeFileSync(injected, 'defect');
        return {};
      },
      verify: (dir, run, timing, provisional) => {
        const early = !phases.includes('close');
        assert.equal(Boolean(provisional), early);
        phases.push('verify');
        const fail = early && scenario === 'repair';
        if (!early && scenario === 'repair') assert.ok(Number.isSafeInteger(timing.repairMs));
        const sha = revision(dir);
        const checks = ['profile-1', 'api', 'cli', 'policy', 'tests', 'scope'].map(id =>
          ({ id, status: fail && ['policy', 'tests'].includes(id) ? 'fail' : 'pass', evidence: 'Fixture result' }));
        if (scenario === 'invalid') checks.pop();
        appendEvent(dir, { verb: 'verify', run, revision: sha, passed: fail ? 4 : 11, total: 11, ...timing });
        return { revision: sha, head: original, checks, regression: fail
          ? { criterion: 'tests', baseline: 'fail', candidate: 'fail', control: 'pass' } : undefined };
      }
    }, { liveVerification: true, guidance: 'causes,minimal,diagnostics' });
    if (scenario === 'invalid') {
      assert.equal(result.state, 'needs_input');
      assert.deepEqual(phases, ['turn', 'verify', 'close']);
      assert.ok(!events(dir).some(e => e.verb === 'create' || e.verb === 'live-feedback'));
      return;
    }
    if (scenario === 'extra prose') {
      assert.equal(result.state, 'needs_input');
      assert.deepEqual(phases, ['turn', 'verify', 'feedback', 'close']);
      assert.ok(!events(dir).some(e => e.verb === 'create'));
      return;
    }
    assert.deepEqual(phases, ['turn', 'verify', 'feedback', 'close', 'verify']);
    assert.equal(result.state, 'verified');
    assert.equal(result.repairs, scenario === 'repair' ? 1 : 0);
    assert.equal(result.reverifiedCommit, scenario === 'repair' ? original : undefined);
    assert.equal(new Set(events(dir).filter(e => e.verb === 'verify').map(e => e.run)).size, 2);
    assert.deepEqual(turns.map(t => t.action), ['auto-resume', 'auto-verify']);
    const s = summarize([{ status: 'complete', turns, final: null }]);
    assert.equal(s.interventions, 0);
    assert.equal(s.totalTokens, 110);
    assert.ok(inspect(dir).confirmed);
  });
}
