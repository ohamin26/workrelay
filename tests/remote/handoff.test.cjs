'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { compare } = require('../migration/contracts.cjs');
const { remoteEffects } = require('../migration/remote-observation.cjs');

const root = path.resolve(__dirname, '../..');
const candidate = path.join(root, '.candidate/common/workrelay.cjs');
const target = 'example-org/submission';
const base = 'docs/reviewed';
const branch = 'feature/report';
const create = `POST repos/${target}/pulls`;
const originalReceipt = 'review-report.full-review.handoff.json';
const currentReceipt = 'review-report.later-pass.handoff.json';
const attempt = 'review-report.publish-attempt.json';
const identity = 'review-report.handoff-pr.json';
const pin = 'review-report.handoff-pin.json';
const requiredRecords = [originalReceipt, pin, identity].sort();

function fixture(scenario, options = {}) {
  const result = spawnSync('ruby', [path.join(__dirname, 'remote-fixture.rb'), scenario], {
    encoding: 'utf8',
    timeout: 180_000,
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      WORKRELAY_REMOTE_NODE: process.execPath,
      WORKRELAY_REMOTE_CANDIDATE: candidate,
      ...options,
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  if (scenario.startsWith('legacy-')) return result.stdout;
  const observation = JSON.parse(result.stdout);
  assert.match(observation.head, /^[a-f0-9]{40}$/);
  assert.equal(observation.prUrl, `https://github.com/${target}/pull/42`);
  return observation;
}

function expectedReceipt(observation) {
  return { status: 'handed_off', target, base, branch, verifiedHead: observation.head, prUrl: observation.prUrl };
}

function assertConfirmed(step, observation, name, expectedRun) {
  const effects = remoteEffects(step);
  assert.equal(effects.code, 0, step.stderr);
  const summary = expectedReceipt(observation);
  assert.deepEqual(JSON.parse(step.stdout), summary);
  assert.equal(step.stderr, '');
  const record = step.added[name];
  if (record) {
    assert.equal(record.mode, 0o600);
    const { schemaVersion, task, run, intakeSha256, planSha256, ...publicResult } = record.record;
    assert.equal(schemaVersion, 1);
    assert.equal(task, 'review-report');
    assert.equal(run, expectedRun);
    assert.match(intakeSha256, /^[a-f0-9]{64}$/);
    assert.match(planSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(publicResult, summary);
  }
  assert.deepEqual(effects.removed, []);
  assert.deepEqual(effects.modified, []);
}

function assertPending(step) {
  const effects = remoteEffects(step);
  assert.equal(effects.code, 1, step.stderr);
  assert.equal(effects.status, 'unconfirmed', step.stdout);
  assert.match(step.stderr, /unconfirm|confirm/i);
  assert.ok(!effects.added.includes(originalReceipt) && !effects.added.includes(currentReceipt));
  assert.ok(!effects.added.includes(identity));
  assert.deepEqual(effects.modified, []);
  assert.deepEqual(effects.removed, []);
}

function assertAttempt(initial, final) {
  assert.equal(initial.mode, 0o600);
  assert.match(initial.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(initial, final);
  const serialized = JSON.stringify(initial.content);
  assert.doesNotMatch(serialized, /Deliver reviewed report|Changed reviewed title|Reviewed public PR body/);
  assert.match(serialized, /[a-f0-9]{64}/);
}

test('original portable handoff assertions pass against the Node candidate', () => {
  const output = fixture('legacy-handoff');
  assert.match(output, /Portable PR handoff tests passed/);
  assert.ok(output.split('\n').filter(line => line.startsWith('PASS:')).length >= 35);
});

test('original finish assertions pass for both provider identities', () => {
  const output = fixture('legacy-finish');
  for (const provider of ['codex', 'claude']) {
    const cases = output.split('\n').filter(line => line.startsWith('PASS: ' + provider + ' '));
    assert.equal(cases.length, 7);
  }
});

test('direct handoff is read-only by default, private on confirmation and idempotent', () => {
  const observation = fixture('direct');
  const [missing, confirmed, repeated] = observation.steps;
  assert.equal(missing.code, 1);
  assert.deepEqual(JSON.parse(missing.stdout), { status: 'no_pr' });
  assert.deepEqual(remoteEffects(missing).added, []);
  assertConfirmed(confirmed, observation, originalReceipt, 'full-review');
  assert.deepEqual(remoteEffects(confirmed).added, requiredRecords);
  assertConfirmed(repeated, observation);
  assert.deepEqual(remoteEffects(repeated).added, []);
  for (const step of observation.steps) assert.deepEqual(remoteEffects(step).writes, []);
});

test('missing publication authority and a read-only request never write to GitHub', () => {
  const { steps } = fixture('permissions');
  for (const step of steps) {
    assert.notEqual(step.code, 0);
    assert.deepEqual(remoteEffects(step).writes, []);
    assert.deepEqual(remoteEffects(step).added, []);
  }
});

test('lost create response with stale listing neither retries a POST nor records false success', () => {
  const observation = fixture('delayed-observation');
  const [first, changedTitle, changedRun, confirmed, repeated] = observation.steps;
  for (const step of [first, changedTitle, changedRun]) assertPending(step);
  assert.ok(remoteEffects(first).added.includes(attempt));
  assert.deepEqual(remoteEffects(first).writes, [create]);
  for (const step of [changedTitle, changedRun, confirmed, repeated]) assert.deepEqual(remoteEffects(step).writes, []);
  assertConfirmed(confirmed, observation, currentReceipt, 'later-pass');
  assertConfirmed(repeated, observation);
  assert.ok(remoteEffects(confirmed).added.includes(currentReceipt));
  assert.deepEqual(remoteEffects(repeated).added, []);
  assert.equal(observation.remotePrCount, 1);
  assertAttempt(observation.initialAttempt, observation.finalAttempt);
  const result = compare({
    'delayed-pr': {
      posts: observation.steps.flatMap(step => remoteEffects(step).writes).filter(operation => operation === create).length,
      receiptsBeforeConfirmation: [first, changedTitle, changedRun]
        .filter(step => [currentReceipt, originalReceipt].some(name => step.added[name])).length,
      receipts: [confirmed, repeated].filter(step => step.added[currentReceipt]).length,
    },
  }, 7);
  assert.equal(result.recover.find(row => row.id === 'delayed-pr').result, 'pass');
});

function faultDriver(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-publish-fault-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(directory, 'flock.node'));
  const file = path.join(directory, 'fault.cjs');
  const skillVersion = fs.readFileSync(path.join(root, 'skills/workrelay/VERSION'), 'utf8').trim();
  buildSync({
    absWorkingDir: root,
    stdin: {
      resolveDir: root, loader: 'ts', contents: `
        import { handoff } from './packages/workrelay/src/github/handoff.ts';
        const [fault, ...args] = process.argv.slice(2);
        void handoff(args, phase => {
          if (phase === fault) process.kill(process.pid, 'SIGKILL');
        }).then(result => {
          if (result.stdout) process.stdout.write(result.stdout);
          if (result.stderr) process.stderr.write(result.stderr);
          process.exitCode = result.code;
        }).catch(() => {
          process.stderr.write('Handoff boundary fixture failed.\\n');
          process.exitCode = 92;
        });
      `,
    },
    outfile: file,
    platform: 'node', format: 'cjs', target: 'node22', bundle: true,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(skillVersion) },
  });
  return file;
}

for (const boundary of ['before-post', 'after-post']) {
  test('publication reconciles or stops after SIGKILL at ' + boundary, t => {
    const observation = fixture(boundary, { WORKRELAY_REMOTE_FAULT_DRIVER: faultDriver(t) });
    const sent = boundary === 'after-post';
    assert.equal(observation.posts, Number(sent));
    assert.equal(observation.remotePrCount, Number(sent));
    assert.equal(observation.interruptedRequests.filter(request => request === create).length, Number(sent));
    assertAttempt(observation.initialAttempt, observation.finalAttempt);
    const [readOnly, explicitRetry] = observation.steps;
    for (const step of observation.steps) assert.deepEqual(remoteEffects(step).writes, []);
    if (sent) {
      assertConfirmed(readOnly, observation, originalReceipt, 'full-review');
      assert.ok(readOnly.added[originalReceipt]);
      assertConfirmed(explicitRetry, observation);
      assert.deepEqual(remoteEffects(explicitRetry).added, []);
    } else {
      assertPending(readOnly);
      assertPending(explicitRetry);
      assert.deepEqual(remoteEffects(readOnly).added, []);
      assert.deepEqual(remoteEffects(explicitRetry).added, []);
      const check = compare({ unconfirmed: { resends: 0, reason: remoteEffects(explicitRetry).status } }, 7);
      assert.equal(check.stop.find(row => row.id === 'unconfirmed').result, 'pass');
    }
  });
}
