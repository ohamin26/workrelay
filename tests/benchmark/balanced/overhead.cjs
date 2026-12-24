'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const { assess, events } = require('../operator/desk.cjs');
const { preparePR, readPR } = require('../operator/pr.cjs');
const { validate } = require('../operator/report.cjs');
const { change } = require('../operator/scenario.cjs');
const { policyPath, stalePolicy } = require('../long/task.cjs');
const { managedRequest, optimized } = require('../efficient/run.cjs');

const observations = path.resolve(__dirname, '../../../docs/benchmark/segments.jsonl');
const profile = '(version 1) (allow default) (deny network*)';
const seatbelt = '/usr/bin/sandbox-exec';
const snapshot = require.resolve('../../qualification/snapshot.cjs');
const namespace = 'workrelay-overhead-';
const fingerprint = work => digest(tree(work));
const timed = block => {
  const start = performance.now();
  const result = block();
  return { result, wallMs: performance.now() - start };
};

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '1' } }).trim();
}

function loadTrials(file = observations) {
  return validate(fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse))
    .map((row, index) => {
      const initial = row.events.find(event => event.verb === 'verify');
      assert.equal(row.status, 'complete');
      assert.equal(initial.injected, true);
      assert.equal(initial.head, row.final.sha, 'A replay must start from the original failed HEAD');
      assert.match(initial.revision, /^[0-9a-f]{64}$/);
      return {
        id: row.wave + row.arm, order: index % 2 ? ['managed', 'direct'] : ['direct', 'managed'],
        sha: row.final.sha, initial, final: row.final
      };
    });
}

function checkout(bundles, scratchDir, trial, mode) {
  const dir = path.join(scratchDir, mode);
  fs.mkdirSync(dir, { mode: 0o700 });
  const work = path.join(dir, 'work');
  git(dir, 'clone', '--quiet', '--branch', 'main', path.join(bundles, trial.id + '.bundle'), work);
  git(work, 'checkout', '--quiet', '-b', 'feature/release-plan', trial.sha);
  git(work, 'remote', 'set-url', 'origin', 'https://github.com/example/semver.git');
  assert.equal(git(work, 'rev-parse', 'HEAD'), trial.sha);
  assert.equal(git(work, 'status', '--porcelain'), '');
  return { dir, work, policy: path.join(work, policyPath), input: fingerprint(work) };
}

function directGrade(work) {
  const input = fingerprint(work);
  const { result, wallMs: validatorMs } = timed(() => assess(work, 'revised'));
  assert.equal(fingerprint(work), input);
  return { input, result, validatorMs };
}

function replayDirect({ work, policy, input }) {
  const contents = fs.readFileSync(policy);
  const check = () => {
    const measurement = timed(() => JSON.parse(execFileSync(seatbelt,
      ['-p', profile, process.execPath, __filename, '--direct-grade', work],
      { cwd: work, env: {}, encoding: 'utf8', timeout: 120_000 })));
    return { ...measurement.result, wallMs: measurement.wallMs };
  };
  fs.writeFileSync(policy, stalePolicy);
  const failure = check();
  assert.equal(failure.input, fingerprint(work));
  fs.writeFileSync(policy, contents);
  const final = check();
  assert.equal(final.input, input);
  assert.equal(git(work, 'status', '--porcelain'), '');
  return { failure, final };
}

function measuredVerification(marks, attempt) {
  const start = marks.find(event => event.phase === 'verifyStarted' && event.attempt === attempt);
  const finish = marks.find(event => event.phase === 'verifyFinished' && event.attempt === attempt);
  assert.ok(start && finish, 'Expected a complete validation interval');
  const elapsed = BigInt(finish.ns) - BigInt(start.ns);
  assert.ok(elapsed > 0n, 'Expected a completed validation interval');
  return Number(elapsed) / 1e6;
}

function managedTimings(marks, supervisedMs, handoffMs) {
  const failureMs = measuredVerification(marks, 1);
  const finalMs = measuredVerification(marks, 2);
  const snapshot = marks.find(event => event.phase === 'snapshotPhases' && event.attempt === 1);
  assert.equal(snapshot?.isolated, true, 'Expected a measured isolated snapshot');
  const { validatorMs, diagnosticMs, snapshotPrepareMs, isolatedMs, snapshotAfterMs } = snapshot.durationsMs;
  const isolationAndStartupMs = isolatedMs - validatorMs - diagnosticMs;
  const snapshotLaunchMs = failureMs - snapshotPrepareMs - isolatedMs - snapshotAfterMs;
  const supervisorOtherMs = supervisedMs - failureMs - finalMs - handoffMs;
  for (const value of [validatorMs, diagnosticMs, snapshotPrepareMs, isolatedMs, snapshotAfterMs,
    isolationAndStartupMs, snapshotLaunchMs, supervisorOtherMs]) assert.ok(Number.isFinite(value) && value >= 0);
  return { supervisedMs, failureMs, finalMs, handoffMs, supervisorOtherMs,
    snapshotPrepareMs, snapshotAfterMs, validatorMs, diagnosticMs, isolationAndStartupMs, snapshotLaunchMs };
}

async function replayManaged({ dir, work, policy, input }, trial) {
  preparePR(dir, true);
  const { wallMs: preflightMs } = timed(() => execFileSync(process.execPath,
    [snapshot, work, process.execPath, '--preflight'], { cwd: work, timeout: 120_000, encoding: 'utf8' }));
  const { wallMs: intakeMs } = timed(() => managedRequest(dir, 'start', undefined, 112));
  change(dir);
  const { wallMs: changeMs } = timed(() => managedRequest(dir, 'change', undefined, 112));
  const markFile = path.join(dir, '.segment-marks.jsonl');
  fs.writeFileSync(markFile, '', { flag: 'wx', mode: 0o600 });
  const contents = fs.readFileSync(policy);
  const turns = [];
  const result = await optimized(dir, {
    open: async live => assert.equal(live, true),
    close: async () => {},
    append: turn => turns.push(turn),
    async turn(_prompt, check, action) {
      assert.equal(action, 'auto-resume');
      const feedback = JSON.parse(await check());
      assert.equal(feedback.action, 'repair');
      assert.equal(feedback.verifiedRepair.path, policyPath);
      assert.equal(fingerprint(work), trial.initial.revision);
      // Scripted provider restores the committed bytes, as in the recorded trial.
      fs.writeFileSync(policy, contents);
      return { status: 'completed', message: 'WORKRELAY_DONE', commands: 0, responses: 0, usage: null };
    }
  }, undefined, { guidance: 'causes,minimal,diagnostics', liveVerification: true });
  assert.deepEqual(turns.map(turn => turn.action), ['auto-resume', 'auto-verify']);
  assert.equal(result.state, 'verified');
  assert.equal(result.reverifiedCommit, trial.sha);
  assert.equal(fingerprint(work), input);
  const history = events(dir);
  const checks = history.filter(event => event.verb === 'verify');
  assert.equal(checks.length, 2);
  const [failure, final] = checks;
  const handoff = history.find(event => event.verb === 'create');
  assert.equal(handoff.sha, trial.sha);
  assert.deepEqual(readPR(dir), { posts: 1, matched: true, sha: trial.sha });
  const marks = fs.readFileSync(markFile, 'utf8').trim().split('\n').map(JSON.parse);
  const timing = managedTimings(marks, turns[1].runMs, handoff.directMs);
  return { preflightMs, intakeMs, changeMs, ...timing, failure, final, confirmed: true };
}

function verifyPair(trial, direct, managed, cleanInput) {
  assert.equal(direct.failure.input, trial.initial.revision);
  assert.equal(managed.failure.revision, trial.initial.revision);
  assert.equal(managed.failure.snapshot, trial.initial.revision);
  assert.equal(managed.final.revision, trial.sha);
  assert.equal(direct.final.input, cleanInput);
  assert.equal(managed.confirmed, true);
  const verdict = ({ passed, total, failed }) => ({
    passed, total, failed: (Array.isArray(failed) ? failed.toSorted() : Object.keys(failed).sort())
  });
  assert.deepEqual(verdict(direct.failure.result), verdict(trial.initial));
  assert.deepEqual(verdict(managed.failure), verdict(trial.initial));
  const pass = { passed: trial.final.passed, total: trial.final.total, failed: [] };
  assert.deepEqual(verdict(direct.final.result), pass);
  assert.deepEqual(verdict(managed.final), pass);
}

async function run(bundles, selected, file = observations) {
  assert.equal(process.platform, 'darwin', 'Snapshot comparison requires macOS Seatbelt');
  bundles = fs.realpathSync(bundles);
  const allTrials = loadTrials(file);
  const trials = selected ? allTrials.filter(trial => trial.id === selected) : allTrials;
  assert.ok(trials.length > 0, 'Unknown historical trial');
  const pairs = [];
  for (const trial of trials) {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), namespace)));
    try {
      const directCheckout = checkout(bundles, directory, trial, 'direct');
      const managedCheckout = checkout(bundles, directory, trial, 'managed');
      assert.equal(directCheckout.input, managedCheckout.input);
      const measurements = {};
      for (const mode of trial.order) {
        measurements[mode] = mode === 'direct' ? replayDirect(directCheckout) : await replayManaged(managedCheckout, trial);
      }
      const { direct, managed } = measurements;
      verifyPair(trial, direct, managed, directCheckout.input);
      pairs.push({
        id: trial.id, sha: trial.sha, order: trial.order, input: directCheckout.input, ...measurements,
        overhead: {
          provisionalCheckDeltaMs: managed.failureMs - direct.failure.wallMs,
          finalCheckDeltaMs: managed.finalMs - direct.final.wallMs,
          managedOutsideIndependentChecksMs: managed.preflightMs + managed.intakeMs + managed.changeMs +
            managed.handoffMs + managed.supervisorOtherMs
        }
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  return { schemaVersion: 1, modelCalls: 0, pairs };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === '--direct-grade') {
    assert.equal(args.length, 2);
    console.log(JSON.stringify(directGrade(args[1])));
  } else {
    assert.ok(args.length === 1 || args.length === 2,
      'Usage: node tests/benchmark/balanced/overhead.cjs HISTORICAL_BUNDLES_DIRECTORY [TRIAL_ID]');
    run(...args).then(result => console.log(JSON.stringify(result, null, 2)),
      error => { console.error(error); process.exitCode = 1; });
  }
}

module.exports = { loadTrials, managedTimings, run, verifyPair };
