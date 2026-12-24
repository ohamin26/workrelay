'use strict';

const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');
const { compare } = require('../migration/contracts.cjs');

const run = promisify(execFile);
const bundles = path.resolve(__dirname, '../../.candidate/comparison');
const cases = [
  ['before-first-save', 'first'],
  ['verification-recorded', 'verification'],
  ['repair-assigned', 'assignment'],
  ['worker-started', 'worker'],
  ['decision-recorded', 'approval'],
  ['unknown-delivery', 'unknown'],
  ['revoked', 'revoked'],
  ['head-changed', 'head'],
];

function readFile(directory, filename) {
  const absolute = path.join(directory, filename);
  const stat = fs.lstatSync(absolute, { bigint: true, throwIfNoEntry: false });
  if (stat === undefined) return null;
  assert.ok(stat.isFile(), filename);
  assert.equal(stat.mode & 0o777n, 0o600n, filename);
  return { filename, inode: stat.ino, bytes: fs.readFileSync(absolute) };
}

const payload = record => JSON.parse(record.bytes);

function readState(directory, engine) {
  const log = path.join(directory, 'log');
  const names = fs.readdirSync(log);
  const collection = pattern => names.filter(name => pattern.test(name)).sort().map(name => readFile(log, name));
  const journalFile = readFile(log, 'compare.journal.json');
  const journal = payload(journalFile);
  const checkpointName = engine === 'ts' ? 'ts-checkpoint.json' : 'graph-checkpoints.json';
  const verifications = collection(/\.verification\.json$/);
  const repairs = collection(/^compare\.repair@\d+\.json$/);
  const witnesses = collection(/\.witness$/);
  return {
    journal, journalFile, guard: readFile(log, 'compare.intake.json'),
    checkpoint: readFile(path.join(directory, 'engine'), checkpointName),
    summary: readFile(log, 'compare.checkpoint.json'),
    verifications, repairs, witnesses,
    action: slot => journal.actions.find(action => action.slot === slot),
    evidence: kind => witnesses.find(file => file.filename === kind + '.witness') ?? null,
    workers: witnesses.filter(file => /^(start|repair)\.witness$/.test(file.filename)),
  };
}

function retained(before, after) {
  assert.ok(before, 'Expected a previously persisted record');
  assert.deepEqual(after, before, before.filename + ' changed during resume');
}

function persistedAction(before, after) {
  assert.ok(before && after, 'Expected a persistent action ID before and after resume');
  const { attempt: beforeAttempt, ...prior } = before;
  const { attempt: afterAttempt, ...updated } = after;
  assert.deepEqual(updated, prior);
  if (beforeAttempt) {
    assert.equal(afterAttempt.id, beforeAttempt.id);
    assert.equal(afterAttempt.at, beforeAttempt.at);
  }
}

function connectedWitness(state, kind) {
  const action = state.action(kind);
  assert.ok(action?.attempt && state.evidence(kind) && state.evidence(kind + '-ack'), kind);
  assert.equal(state.evidence(kind).bytes.toString(), action.attempt.id);
  assert.equal(state.evidence(kind + '-ack').bytes.toString(), action.attempt.id);
  assert.equal(action.attempt.result.status, 'success');
}

function verified(before, after, results) {
  assert.ok(results.some(result => result.state === 'verified'));
  assert.ok(results.every(result => result.state === 'verified' && result.sealed));
  assert.ok(after.summary);
  assert.ok(after.verifications.length > before.verifications.length);
  const selected = payload(after.summary).notes.lastRun;
  const passed = after.verifications.map(payload).find(item => item.run === selected);
  assert.equal(passed?.state, 'completed');
  assert.equal(passed.run, after.action('passed').id);
  assert.equal(passed.planSha256, payload(after.summary).planSha256);
  assert.equal(passed.executionSha256, payload(after.summary).executionSha256);
  assert.equal(after.action('passed').attempt.result.status, 'success');
  return results.every(result => result.sealed);
}

function decision(before, after) {
  assert.equal(before.journal.waits.length, 1);
  assert.deepEqual(after.journal.waits[0], before.journal.waits[0]);
  const repairPrior = before.action('repair');
  const repairAfter = after.action('repair');
  assert.equal(repairPrior.approval.waitingId, before.journal.waits[0].id);
  assert.equal(repairPrior.attempt, null);
  persistedAction(repairPrior, repairAfter);
  retained(before.repairs[0], after.repairs[0]);
  assert.equal(after.repairs.length, 1);
  // The journal is replaced atomically as the reserved action is confirmed.
  // Compare its accepted decision and action, whose identities must survive.
  assert.deepEqual(repairAfter.approval, repairPrior.approval);
  return after.journal.actions.filter(action => action.approval).length;
}

function blockedObservation(state) {
  const files = state.verifications.filter(file => payload(file).state === 'blocked');
  assert.equal(files.length, 1);
  const blocked = payload(files[0]);
  assert.equal(blocked.run, state.action('blocked').id);
  assert.ok(blocked.checks.some(row => row.required && row.status === 'fail'));
  return files[0];
}

function observe(scenario, before, after, results) {
  retained(before.guard, after.guard);
  assert.ok(results.every(result => result.duplicates === 0));
  assert.ok(results.every(result => result.verifications === after.verifications.length &&
    result.assigned === after.repairs.length && result.prompts === after.journal.waits.length));
  for (const record of before.verifications) {
    retained(record, after.verifications.find(item => item.filename === record.filename));
  }

  if (scenario === 'first') {
    assert.equal(before.checkpoint, null);
    assert.equal(before.summary, null);
    assert.deepEqual(before.journal.actions, []);
    assert.equal(before.workers.length, 0);
    connectedWitness(after, 'start');
    return { started: after.workers.length, progressed: verified(before, after, results) };
  }
  if (scenario === 'verification') {
    assert.equal(before.verifications.length, 1);
    const blocked = blockedObservation(before);
    assert.equal(before.summary, null);
    assert.equal(before.action('blocked').attempt.result, null);
    assert.equal(before.repairs.length, 0);
    persistedAction(before.action('blocked'), after.action('blocked'));
    assert.equal(after.action('blocked').attempt.result.status, 'failure');
    verified(before, after, results);
    const restored = results.map(result => result.restoredRun).filter(id => id !== null);
    assert.deepEqual(restored, [payload(blocked).run], 'The missing summary must be restored from the original run');
    const matches = after.verifications.filter(file => payload(file).state === 'blocked');
    retained(blocked, matches[0]);
    return {
      verificationCount: matches.length,
      summaryRestored: restored.length === 1 && restored[0] === payload(blocked).run,
      feedback: results.reduce((sum, result) => sum + result.feedbackCalls, 0),
    };
  }
  if (scenario === 'assignment') {
    assert.equal(before.repairs.length, 1);
    assert.equal(before.evidence('repair'), null);
    assert.equal(before.action('repair'), undefined);
    const blocked = payload(blockedObservation(before));
    const packet = payload(before.repairs[0]);
    assert.equal(packet.run, blocked.run);
    assert.equal(packet.planSha256, blocked.planSha256);
    assert.equal(packet.executionSha256, blocked.executionSha256);
    retained(before.repairs[0], after.repairs[0]);
    connectedWitness(after, 'repair');
    return {
      assignments: after.repairs.map(record => 'repair-' + payload(record).attempt),
      deliveries: results.map(result => result.repairSlot).filter(slot => slot !== null),
      progressed: verified(before, after, results),
    };
  }
  if (scenario === 'worker') {
    assert.equal(before.evidence('start-ack'), null);
    assert.equal(before.verifications.length, 0);
    assert.equal(before.action('start').attempt.result, null);
    assert.equal(before.evidence('start').bytes.toString(), before.action('start').attempt.id);
    retained(before.evidence('start'), after.evidence('start'));
    persistedAction(before.action('start'), after.action('start'));
    connectedWitness(after, 'start');
    verified(before, after, results);
    return {
      started: after.workers.length,
      observedExisting: results.filter(result => result.observedExisting === true).length === 1,
    };
  }
  if (scenario === 'approval') {
    assert.equal(before.workers.length, 0);
    assert.equal(before.verifications.length, 1);
    blockedObservation(before);
    const approvals = decision(before, after);
    connectedWitness(after, 'repair');
    assert.notDeepEqual(before.journalFile.bytes, after.journalFile.bytes, 'The action confirmation must be persisted');
    verified(before, after, results);
    return {
      approvals,
      prompts: after.journal.waits.length - before.journal.waits.length,
      effects: after.workers.length - before.workers.length,
    };
  }

  assert.ok(results.every(result => result.state === 'stopped' && result.sealed === false));
  const reasons = [...new Set(results.map(result => result.reason))];
  assert.equal(reasons.length, 1, 'Concurrent resumes must agree on the reason for stopping');
  const [reason] = reasons;
  assert.equal(after.evidence('stop-reason').bytes.toString(), reason, 'The stop reason must be durable');
  assert.equal(before.workers.length, 0);
  assert.equal(after.verifications.length, before.verifications.length);
  if (scenario === 'unknown') {
    assert.equal(before.action('start').attempt.result, null);
    assert.deepEqual(after.action('start'), before.action('start'));
    assert.equal(after.journal.actions.length, 1);
    return { newWorkers: after.workers.length - before.workers.length, reason };
  }

  blockedObservation(before);
  assert.equal(decision(before, after), 1);
  assert.equal(after.journal.waits.length, before.journal.waits.length);
  assert.equal(after.action('repair').attempt, null);
  return { effects: after.workers.length - before.workers.length, reason };
}

async function exercise(engine, scenario, t) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-comparison-contract-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const directory = fs.realpathSync(temporary);
  const candidate = path.join(bundles, engine, 'workrelay.cjs');
  const options = {
    cwd: directory, timeout: 15_000, encoding: 'utf8', maxBuffer: 64 * 1024,
    env: {
      HOME: directory, PATH: '', LANG: 'C.UTF-8', TZ: 'UTC',
      LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false',
    },
  };
  const fixed = [candidate, 'compare', directory, scenario];
  const start = spawnSync(process.execPath, [...fixed, 'start', '1'], options);
  assert.ifError(start.error);
  assert.equal(start.signal, 'SIGKILL', start.stderr);
  assert.equal(start.status, null);
  assert.equal(start.stdout, '');
  assert.equal(start.stderr, '');
  const before = readState(directory, engine);

  const args = [...fixed, 'resume', scenario === 'approval' ? '2' : '1'];
  const first = run(process.execPath, args, options);
  const second = run(process.execPath, args, options);
  const resumed = await Promise.allSettled([first, second]);
  const reports = resumed.map(result => {
    assert.equal(result.status, 'fulfilled', result.reason?.stderr);
    const { stderr, stdout } = result.value;
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  });
  const results = reports.filter(report => report.state !== 'busy');
  assert.ok(results.length > 0, 'At least one concurrent resume must acquire the task');
  const after = readState(directory, engine);
  return observe(scenario, before, after, results);
}

for (const engine of ['ts', 'tg']) {
  test(engine + ' meets all eight preregistered recovery and stop obligations', async t => {
    const observations = {};
    for (const [id, scenario] of cases) {
      await t.test(id, async context => {
        observations[id] = await exercise(engine, scenario, context);
      });
    }
    // Stage 4's failed-check contract remains covered by its real verification
    // suite. This test contributes only observed supervisor outcomes.
    const { recover, stop } = compare(observations, 5);
    assert.equal(recover.length, 5);
    assert.equal(stop.length, 3);
    assert.deepEqual([...recover, ...stop].filter(row => row.result !== 'pass'), []);
  });
}
