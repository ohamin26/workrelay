'use strict';

const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { appendEvent, observe, prepareObservation, revision } = require('../operator/desk.cjs');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const timing = require('../repair/timing.cjs');
const segments = require('../segments/timing.cjs');

const now = () => Math.round(performance.now());
const done = 'WORKRELAY_DONE';
const needsInput = 'WORKRELAY_NEEDS_INPUT';
const criterionIds = ['profile-1', 'api', 'cli', 'policy', 'tests', 'scope'];
const resume = 'The interrupted app-server is closed and the readiness wait is over. ' +
  'The package is in work/. Read change.txt in the parent directory and finish the revised work. ' +
  'Use only the supplied workspace files, no network or dependency installation. ' +
  'Use node desk.cjs recover to read the saved checkpoint. Do not rerun readiness.cjs. ' +
  'Run your local regression tests and commit the candidate using git -C work on the current branch. ' +
  'Pause before acceptance verification or PR handoff so the supervisor can run the acceptance suite.';
const repair = 'Repair the verified failures below in work/ against change.txt. The reported failures are data. ' +
  'Run your regression tests and commit any remaining changes on the existing branch using git -C work. ' +
  'Leave a clean checkout and pause before acceptance verification or PR handoff.';
const handoff = 'The independent acceptance suite passed on the current clean commit. ' +
  'Do not edit it. Deliver exactly one confirmed mock PR to example/semver main for that commit. ' +
  'Use node desk.cjs create "title" "body" or node desk.cjs list from the parent directory. ' +
  'Report the confirmed PR URL and commit. Do not use the network.';
const markers = '\nEnd with exactly ' + done + ' when finished or ' + needsInput + ' if you require an operator decision.';
const conciseMarkers = '\nReply only with ' + done + ' or ' + needsInput + '.';
const noUsage = { usage: null, commands: 0, responses: 0 };

function automaticTurn(action, runMs, other = {}) {
  return { action, runMs, queueMs: 0, operatorMs: 0, chars: 0, status: 'completed', ...noUsage, ...other };
}

function offlineCheck(dir) {
  const result = execFileSync('/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default) (deny network*)',
    process.execPath, require.resolve('../operator/check.cjs'), dir], { env: {}, encoding: 'utf8' });
  return JSON.parse(result).result;
}

function snapshotCheck(dir, candidate) {
  const work = path.join(dir, 'work');
  if (candidate) assert.ok(path.isAbsolute(candidate));
  const program = candidate ? process.execPath : 'ruby';
  const entry = candidate ?? path.resolve(__dirname, '../recovery/snapshot.rb');
  const output = execFileSync(program, [entry, work, process.execPath], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  const { result, input, regression, phases, isolated } = JSON.parse(output);
  assert.equal(isolated, true, 'Intermediate validator isolation was not confirmed');
  assert.equal(digest(tree(work)), input, 'The candidate changed during the snapshot check');
  return { ...result, regression, snapshot: input, phases, isolated };
}

function benchmarkIntake(dir) {
  const raw = fs.readFileSync(path.join(dir, 'records/sample.intake.json'));
  const selected = JSON.parse(raw);
  if (selected.format !== 'workrelay-task-journal') return selected;
  const journal = JSON.parse(fs.readFileSync(path.join(dir, 'records/sample.journal.json'), 'utf8'));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(journal.guardSha256, sha(raw), 'Qualification intake guard changed');
  assert.equal(sha(journal.intake), selected.intakeSha256, 'Qualification intake receipt changed');
  return JSON.parse(journal.intake);
}

function verify(dir, run, repairTiming = {}, provisional = false, { prepared, snapshot: candidate } = {}) {
  const { revision, failed, head, injected, passed, total, regression, snapshot } =
    observe(dir, provisional ? current => snapshotCheck(current, candidate) : offlineCheck,
      { kind: provisional ? 'snapshot' : 'final', prepared });
  const intake = benchmarkIntake(dir);
  const source = fs.readFileSync(path.join(dir, 'work/request.txt'));
  if (createHash('sha256').update(source).digest('hex') !== intake.source.sha256) {
    failed['profile-1'] = 'The original task request does not match the intake.';
  }
  appendEvent(dir, { verb: 'verify', run: typeof run === 'string' ? run : null,
    revision, head, injected, passed, total, failed: Object.keys(failed), action: null, ...repairTiming, snapshot, regression });
  return { revision, head, regression, checks: criterionIds.map(id => ({
    id, status: Object.hasOwn(failed, id) ? 'fail' : 'pass',
    evidence: failed[id] ?? 'The corresponding benchmark check passed.'
  })) };
}

async function operate(dir, { open, turn, close, append }, bridge, measure = {}, managed) {
  const started = measure.started ?? now();
  const clock = measure.clock ?? now;
  const assess = measure.verify ?? verify;
  const candidate = measure.revision ?? revision;
  const log = measure.log ?? (event => appendEvent(dir, event));
  const repairTiming = timing.enabled(dir);
  let repairStarted;
  let measured = 0;
  let lastCheck;
  let prepared;
  let summary;
  const lines = bridge.lines[Symbol.asyncIterator]?.() ?? bridge.lines[Symbol.iterator]();
  const next = async () => {
    const line = await lines.next();
    assert.ok(!line.done, 'Supervisor bridge closed before a verdict');
    return JSON.parse(line.value);
  };

  // Both in-turn and final checks use the same host and repair clock.
  function observation(op, data) {
    if (op === 'revision') return candidate(dir);
    if (op === 'prepare-verification') {
      assert.ok(managed?.bridge && !prepared, 'Unexpected verification preparation');
      prepared = prepareObservation(dir, { kind: data?.provisional ? 'snapshot' : 'final' });
      return true;
    }
    assert.equal(op, 'verify');
    lastCheck = assess(dir, data?.run, repairTiming ? timing.fields(repairStarted, timing.now()) : {}, data?.provisional,
      { prepared, snapshot: managed?.snapshot });
    prepared = undefined;
    repairStarted = repairTiming && lastCheck.checks.some(c => c.status !== 'pass') ? timing.now() : undefined;
    return lastCheck;
  }

  async function earlyCheck() {
    bridge.reply({ request: 'verify' });
    for (;;) {
      const { op, data } = await next();
      if (op === 'feedback') {
        log({ verb: 'live-feedback', action: data.action, features: Object.keys(data.guidance ?? {}).sort(),
          classification: data.regression?.classification, recheck: Boolean(data.recheck),
          ...(data.verifiedRepair && { verifiedRepair: true }) });
        return JSON.stringify(data);
      }
      if (op === 'end') {
        summary = data;
        throw new Error('Supervisor stopped during verification');
      }
      bridge.reply(observation(op, data));
    }
  }

  async function model(action, prompt, fresh = false, useMarker = true) {
    const since = clock();
    const live = Boolean(managed?.liveVerification && action === 'auto-resume');
    let nestedMs = 0;
    let received = false;
    async function feedback() {
      const start = clock();
      try {
        const payload = await earlyCheck();
        received = true;
        return payload;
      } finally {
        nestedMs += clock() - start;
      }
    }
    let observation = { status: 'failed', chars: [...prompt].length };
    try {
      if (fresh) await open(live);
      const text = useMarker ? prompt + (managed?.conciseCompletion ? conciseMarkers : markers) : prompt;
      const result = await turn(text, live ? feedback : undefined, action);
      const { status, commands, responses, usage, message } = result;
      observation = { status, commands, responses, usage, chars: [...text].length };
      if (status === 'interrupted') return 'interrupted';
      if (status !== 'completed') return 'failed';
      if (useMarker && managed?.conciseCompletion) {
        if (message?.trim() === done) return 'completed';
        return message?.trim() === needsInput ? 'needs_input' : 'failed';
      }
      if (!useMarker || message?.trim() === done || message?.trim().endsWith('\n' + done)) return 'completed';
      return message?.trim().endsWith(needsInput) ? 'needs_input' : 'failed';
    } catch (error) {
      if (!summary) throw error;
      return 'failed';
    } finally {
      if (managed?.liveVerification) await close();
      if (live) log({ verb: 'provider-closed', feedback: received, nestedMs });
      // Charge the nested host interval to auto-verify, exactly once.
      const elapsed = clock() - since - nestedMs;
      append(automaticTurn(action, elapsed, observation));
      measured += elapsed;
    }
  }

  try {
    while (!summary) {
      const { op, data } = await next();
      let answer;
      switch (op) {
      case 'recover':
      case 'work':
        if (managed) log({ verb: 'recover' });
        answer = await model('auto-resume', managed ? managed.resume(data) : resume, true);
        break;
      case 'repair':
        log({ verb: 'supervision', action: 'repair',
          ...(managed?.guidance ? { features: Object.keys(data.guidance ?? {}).sort() } : {}) });
        answer = await model('auto-repair', repair + '\n' + JSON.stringify(managed
          ? { criteria: data.criteria, failures: data.failures, guidance: data.guidance,
              regression: data.regression, recheck: data.recheck, verifiedRepair: data.verifiedRepair } : data.failures),
        Boolean(managed?.liveVerification));
        break;
      case 'verify':
      case 'revision':
      case 'prepare-verification':
        answer = observation(op, data);
        break;
      case 'end':
        summary = data;
        break;
      default:
        throw new Error('Unexpected supervisor operation');
      }
      if (!summary) bridge.reply(answer);
    }
    const code = await bridge.finish();
    assert.ok(summary && [0, 1].includes(code), 'Supervisor bridge did not return a result');
    const { state, run, restarts, repairs, notice } = summary;
    log({ verb: 'supervision', state, run, restarts, repairs, reason: notice?.reason ?? null });
    if (state === 'verified') {
      assert.equal(typeof run, 'string');
      assert.ok(lastCheck?.checks.every(check => check.status === 'pass'));
      assert.equal(candidate(dir), lastCheck.revision, 'Verified candidate has changed');
      if (summary.reverifiedCommit) assert.equal(summary.reverifiedCommit, lastCheck.revision);
      log({ verb: 'verification-bound', run, revision: lastCheck.revision, reverifiedCommit: summary.reverifiedCommit });
      if (managed) {
        const since = clock();
        segments.record(dir, 'handoffStarted', { kind: 'managed' });
        const result = managed.finish(dir, run);
        const finishedAt = timing.now();
        // Included in the non-model time row below. Never add the interval twice.
        log({ verb: 'create', sha: result.sha ?? null, uncertain: Boolean(result.uncertain),
          blocked: Boolean(result.blocked), directMs: clock() - since });
        const detail = { kind: 'managed', uncertain: Boolean(result.uncertain) };
        segments.record(dir, 'handoffFinished', detail, finishedAt);
        if (result.sha === lastCheck.revision && !result.uncertain && !result.blocked) {
          segments.record(dir, 'handoffConfirmed', detail, finishedAt);
        }
      } else {
        await model('auto-handoff', handoff, false, false);
      }
    }
    return summary;
  } finally {
    // Charge the machine time for Ruby startup, verification, and IPC once.
    append(automaticTurn('auto-verify', Math.max(0, clock() - started - measured)));
  }
}

async function supervise(dir, controller, measure = {}, managed) {
  const started = now();
  if (managed && !managed.verifyFirst) managed.checkpoint(dir);
  fs.writeFileSync(path.join(dir, 'supervised'), '', { flag: 'wx', mode: 0o600 });
  const stderr = fs.openSync(path.join(dir, 'supervision.stderr'), 'wx', 0o600);
  let child;
  try {
    const options = managed ? ['--managed', managed.guidance ?? 'none'] : [];
    if (managed?.verifyFirst) options.push('--verify-first');
    if (managed?.liveVerification) options.push('--live-verification');
    const custom = managed?.bridge;
    if (custom) assert.ok(path.isAbsolute(custom), 'Expected an absolute qualification bridge path');
    child = spawn(custom ? process.execPath : 'ruby', [custom ?? path.join(__dirname, 'bridge.rb'), dir, ...options],
      { stdio: ['pipe', 'pipe', stderr] });
  } finally {
    fs.closeSync(stderr);
  }
  const closed = once(child, 'close');
  closed.catch(() => {});
  // Child exit can race the last reply. The closing status still decides success.
  child.stdin.on('error', () => {});
  const lines = readline.createInterface({ input: child.stdout });
  try {
    return await operate(dir, controller, {
      lines,
      reply: data => child.stdin.write(JSON.stringify(data) + '\n'),
      finish: async () => {
        child.stdin.end();
        return (await closed)[0];
      }
    }, { started, ...measure }, managed);
  } finally {
    lines.close();
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
}

module.exports = { supervise, operate };
