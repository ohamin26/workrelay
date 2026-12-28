'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const buildRecoveryRuntime = require('./recovery-runtime.cjs');

const authenticatedCodex = process.env.WORKRELAY_RECOVERY_AUTHENTICATED_CODEX;
const task = 'recovery';
const scenarios = ['first', 'verification', 'assignment', 'approval', 'worker', 'received'];
let scratch;
let bundle;

before(async () => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-recovery-build-')));
  bundle = await buildRecoveryRuntime(scratch);
});
after(() => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }); });

const providerDouble = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const resultLog = process.env.WORKRELAY_RECOVERY_WORKERS;
const gate = process.env.WORKRELAY_RECOVERY_GATE;
const session = 'df162e55-98ec-4a55-a5a8-629c188ab43d';
const provider = path.basename(process.argv[1]);
let prompt = '';
process.stdin.setEncoding('utf8').on('data', text => { prompt += text; });
process.stdin.on('end', () => {
  const packet = JSON.parse(prompt.trimEnd().split('\\n').at(-1));
  if (packet.stage !== process.env.WORKRELAY_RECOVERY_STAGE || !packet.request.includes('without editing')) process.exit(65);
  fs.appendFileSync(resultLog, JSON.stringify({ provider, stage: packet.stage }) + '\\n', { mode: 0o600 });
  if (provider === 'codex') console.log(JSON.stringify({ type: 'thread.started', thread_id: session }));
  function finish() {
    if (provider === 'codex') {
      console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'WORKRELAY_DONE' } }));
      console.log(JSON.stringify({ type: 'turn.completed' }));
    } else console.log(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE', session_id: session,
    }));
  }
  if (!gate) finish();
  else {
    const expire = Date.now() + 9000;
    const timer = setInterval(() => {
      if (Date.now() >= expire) process.exit(1);
      if (fs.existsSync(gate)) { clearInterval(timer); finish(); }
    }, 15);
  }
});
`;

const validator = `#!${process.execPath}
const fs = require('node:fs');
const log = process.env.WORKRELAY_RECOVERY_VALIDATOR;
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const initial = !fs.existsSync(log);
const fail = process.env.WORKRELAY_RECOVERY_STAGE === 'repair' && initial;
fs.appendFileSync(log, JSON.stringify({ run: input.run, revision: input.revision, failed: fail }) + '\\n', { mode: 0o600 });
process.stdout.write(JSON.stringify(input.criteria.map(({ id }) => ({
  id, status: fail && id === 'profile-1' ? 'fail' : 'pass', source: 'command',
  evidence: fail ? 'Fixture initial validation requires one follow-up turn.' : 'Fixture validation passed.',
}))));
`;

const codexWrapper = `#!/bin/sh
printf '%s\\n' '{"provider":"codex"}' >> "$WORKRELAY_RECOVERY_WORKERS" || exit 70
exec "$WORKRELAY_RECOVERY_CODEX" "$@"
`;

// Forward the real session event unchanged, then hold subsequent bytes until
// the test has terminated the supervisor. The provider and witness survive
// independently. This controls when acknowledgement evidence reaches disk.
const gatedCodex = `#!${process.execPath}
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const entry = process.env.WORKRELAY_RECOVERY_CODEX;
const gate = process.env.WORKRELAY_RECOVERY_GATE;
fs.appendFileSync(process.env.WORKRELAY_RECOVERY_WORKERS, '{"provider":"codex"}\\n', { mode: 0o600 });
const codex = spawn(entry, process.argv.slice(2), { stdio: ['inherit', 'pipe', 'inherit'] });
let pending = '';
let forwarded = false;
codex.stdout.setEncoding('utf8').on('data', chunk => {
  if (forwarded) { process.stdout.write(chunk); return; }
  pending += chunk;
  if (pending.length > 1024 * 1024) { codex.kill('SIGKILL'); return; }
  let end;
  while ((end = pending.indexOf('\\n')) !== -1) {
    const line = pending.slice(0, end + 1);
    pending = pending.slice(end + 1);
    process.stdout.write(line);
    let type;
    try { type = JSON.parse(line).type; } catch {}
    if (type !== 'thread.started') continue;
    codex.stdout.pause();
    const timer = setInterval(() => {
      if (!fs.existsSync(gate)) return;
      clearInterval(timer);
      forwarded = true;
      process.stdout.write(pending);
      pending = '';
      codex.stdout.resume();
    }, 15);
    break;
  }
});
codex.stdout.on('end', () => { if (pending) process.stdout.write(pending); });
codex.on('error', () => { process.exitCode = 70; });
codex.on('close', (code, signal) => { process.exitCode = signal ? 1 : (code ?? 1); });
`;

function entries(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function recorded(directory, filename) {
  const file = path.join(directory, filename);
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  assert.ok(stat.isFile(), filename);
  assert.equal(stat.mode & 0o777n, 0o600n, filename);
  const bytes = fs.readFileSync(file);
  return { filename, ino: stat.ino, bytes, data: JSON.parse(bytes) };
}

function state(directory) {
  const filenames = fs.readdirSync(directory);
  const find = pattern => filenames.filter(name => pattern.test(name)).map(name => recorded(directory, name));
  const journal = recorded(directory, task + '.journal.json');
  return {
    guard: recorded(directory, task + '.intake.json'),
    summary: recorded(directory, task + '.checkpoint.json'),
    supervision: recorded(directory, task + '.supervision.json'),
    waits: journal.data.waits, actions: journal.data.actions,
    verifications: find(/\.verification\.json$/),
    seals: find(/\.observation\.json$/),
    repairs: find(/\.repair@\d+\.json$/),
    workers: find(/\.worker-[a-f\d-]+\.started\.json$/),
    grants: find(/\.worker-[a-f\d-]+\.launch\.json$/),
    receipts: find(/\.worker-[a-f\d-]+\.receipt\.json$/),
    acknowledgements: find(/\.worker-[a-f\d-]+\.ack\.json$/),
    sessions: find(/\.worker-[a-f\d-]+\.session\.json$/),
    finished: find(/\.worker-[a-f\d-]+\.finished\.json$/),
    turns: find(/\.turn-[a-f\d-]+\.json$/),
  };
}

function same(before, after) {
  assert.ok(before);
  assert.deepEqual(after, before, before.filename + ' changed after recovery');
}

function retained(before, after, group) {
  for (const record of before[group]) {
    same(record, after[group].find(candidate => candidate.filename === record.filename));
  }
}

function killed(result, boundary) {
  assert.equal(result.signal, 'SIGKILL', boundary + ' did not reach the fault point: ' + result.stderr + result.stdout);
  assert.equal(result.code, null);
  assert.equal(result.stdout + result.stderr, '');
}

function assertPrior(f, boundary, prior) {
  assert.equal(prior.guard.data.runId, prior.supervision.data.runId);
  if (boundary === 'first') {
    assert.equal(prior.actions.length, 0);
    assert.equal(prior.grants.length, 0);
    assert.equal(f.checks().length, 0);
  }
  if (f.repair) {
    assert.equal(prior.verifications.length, 1);
    assert.equal(prior.seals.length, 1);
    const blocked = prior.verifications[0].data;
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.revision, f.head);
    assert.equal(blocked.run, prior.actions[0].id);
    assert.equal(prior.actions[0].attempt.id, prior.seals[0].data.attempt);
    assert.equal(prior.grants.length, 0);
    assert.deepEqual(f.checks(), [{ run: blocked.run, revision: f.head, failed: true }]);
    if (boundary === 'verification') {
      assert.equal(prior.summary.data.notes.lastRun, null);
      assert.equal(prior.actions[0].attempt.result, null);
      assert.equal(prior.repairs.length, 0);
    } else {
      assert.equal(prior.summary.data.notes.lastRun, blocked.run);
      assert.equal(prior.actions[0].attempt.result.status, 'failure');
      assert.equal(prior.repairs.length, 1);
      assert.equal(prior.repairs[0].data.attempt, 1);
      assert.equal(prior.repairs[0].data.run, blocked.run);
    }
  }
  if (boundary === 'approval') {
    assert.equal(prior.waits.length, 1);
    assert.equal(prior.actions.length, 1);
    assert.deepEqual(prior.actions[0].approval, { waitingId: prior.waits[0].id, decisionId: 'd1' });
    assert.equal(prior.actions[0].attempt, null);
    assert.equal(prior.grants.length, 0);
  }
  if (boundary === 'turn-saved' || boundary === 'turn-confirmed') {
    const { attempt } = prior.actions[0];
    assert.equal(prior.turns.length, 1);
    assert.equal(prior.turns[0].data.attempt, attempt.id);
    assert.equal(prior.turns[0].data.result, 'completed');
    assert.equal(prior.verifications.length, 0);
    assert.equal(f.workers().length, 1);
    assert.equal(f.checks().length, 0);
    if (boundary === 'turn-saved') assert.equal(attempt.result, null);
    else assert.deepEqual(attempt.result, {
      status: 'success', evidenceSha256: createHash('sha256').update(prior.turns[0].bytes).digest('hex'),
    });
  } else if (boundary === 'worker' || boundary === 'received') {
    assert.equal(prior.grants.length, 1);
    assert.equal(prior.workers.length, 1);
    assert.equal(prior.turns.length, 0);
    assert.equal(prior.verifications.length, 0);
    assert.equal(prior.actions[0].attempt.result, null);
    assert.equal(prior.actions[0].attempt.id, prior.grants[0].data.spec.attempt);
    if (boundary === 'worker') {
      assert.equal(prior.finished.length, 0);
      assert.equal(prior.acknowledgements.length, 0);
    } else {
      assert.equal(prior.finished.length, 1);
      assert.equal(prior.finished[0].data.result, 'completed');
      assert.equal(prior.acknowledgements.length, 1);
    }
    assert.equal(f.workers().length, 1);
  } else {
    assert.equal(f.workers().length, 0);
  }
}

async function exercise(t, provider, boundary, real = false) {
  const f = fixture(t, provider, boundary, real);
  if (boundary === 'approval') {
    const waiting = await f.launch('run', { access: 'needs_input' }).result;
    assert.equal(waiting.code, 1, waiting.stderr);
    assert.equal(waiting.signal, null);
    const status = JSON.parse(waiting.stdout);
    const notice = JSON.parse(waiting.stderr);
    assert.equal(status.state, 'needs_input');
    assert.equal(status.reason, 'approval_required');
    assert.equal(notice.waitId, status.waitId);
    assert.equal(f.workers().length, 0);
    killed(await f.launch('resume', { fault: boundary, wait: status.waitId }).result, boundary);
  } else if (boundary === 'worker') {
    const running = f.launch('run');
    const pattern = /\.worker-[a-f\d-]+\.started\.json$/;
    const observed = await until(() => {
      const files = fs.readdirSync(f.records);
      const published = filename => fs.statSync(path.join(f.records, filename)).nlink === 1;
      return files.some(filename => pattern.test(filename) && published(filename)) && f.workers().length > 0 &&
        // The detached Codex witness can still publish a session while the worker is gated.
        (provider !== 'codex' || files.some(filename => filename.endsWith('.session.json') && published(filename)));
    }, real ? 12_000 : 5000, 'Provider start evidence was not written.');
    assert.ok(observed);
    assert.equal(state(f.records).acknowledgements.length, 0, 'Worker already acknowledged before the fault');
    running.child.kill('SIGKILL');
    killed(await running.result, boundary);
    if (!real) {
      const snapshot = () => fs.readdirSync(f.records).sort().map(name => {
        const file = path.join(f.records, name);
        const { ino, mtimeNs } = fs.statSync(file, { bigint: true });
        return { name, ino, mtimeNs, bytes: fs.readFileSync(file) };
      });
      const before = snapshot();
      const last = f.status();
      assert.equal(last.state, 'running');
      await delay(80);
      assert.deepEqual(f.status(), last);
      assert.deepEqual(snapshot(), before);
      assert.equal(f.workers().length, 1);
      assert.equal(f.checks().length, 0);
    }
  } else {
    killed(await f.launch('run', { fault: boundary }).result, boundary);
  }

  const prior = state(f.records);
  assertPrior(f, boundary, prior);
  // Entering the fresh delivery path would kill either contender before it could send.
  const options = prior.turns.length ? { fault: 'dispatch' } : {};
  const first = f.launch('resume', options);
  const second = f.launch('resume', options);
  f.release();
  const observed = await Promise.allSettled([first.result, second.result]);
  const resumed = observed.map(result => {
    assert.equal(result.status, 'fulfilled', result.reason?.message);
    return result.value;
  });
  const successful = resumed.filter(result => result.code === 0);
  assert.ok(successful.length >= 1, JSON.stringify(resumed));
  for (const result of resumed) {
    assert.equal(result.signal, null);
    if (result.code === 64) {
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /Cannot start or inspect supervision/);
    } else {
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stderr, '', 'Recovery requested another decision');
      const status = JSON.parse(result.stdout);
      assert.equal(status.state, 'verified');
      assert.equal(status.liveVerification, false);
      assert.equal(status.restarts, 0);
      assert.equal(status.repairs, f.repair ? 1 : 0);
      if (f.repair) assert.equal(status.reverifiedCommit, f.head);
    }
  }
  const final = state(f.records);
  same(prior.guard, final.guard);
  same(prior.supervision, final.supervision);
  for (const group of ['verifications', 'seals', 'repairs', 'grants', 'receipts', 'workers', 'acknowledgements', 'finished', 'turns']) {
    retained(prior, final, group);
  }
  assert.deepEqual(final.waits, prior.waits);
  for (const action of prior.actions) {
    const { attempt, ...old } = action;
    const current = final.actions.find(row => row.slot === action.slot);
    const { attempt: recovered, ...after } = current;
    assert.deepEqual(after, old);
    if (attempt) assert.equal(recovered.id, attempt.id);
  }
  assert.equal(final.grants.length, 1);
  assert.equal(final.workers.length, 1);
  assert.equal(final.finished.length, 1);
  assert.equal(final.acknowledgements.length, 1);
  assert.equal(final.turns.length, 1);
  assert.equal(final.repairs.length, f.repair ? 1 : 0);
  assert.equal(final.actions.filter(action => action.approval).length, boundary === 'approval' ? 1 : 0);
  assert.equal(f.workers().length, 1, 'Provider executable launched more than once');
  assert.throws(() => process.kill(final.workers[0].data.worker, 0), { code: 'ESRCH' });
  assert.throws(() => process.kill(-final.workers[0].data.group, 0), { code: 'ESRCH' });
  const finalRun = final.summary.data.notes.lastRun;
  const completed = final.verifications.find(record => record.data.run === finalRun);
  assert.equal(completed.data.state, 'completed');
  assert.equal(completed.data.revision, f.head);
  assert.equal(final.verifications.length, f.repair ? 2 : 1);
  assert.equal(final.seals.length, final.verifications.length);
  const checks = f.checks();
  assert.equal(checks.length, final.verifications.length, 'Independent validation was repeated for a saved run.');
  assert.deepEqual(checks.map(check => check.failed), f.repair ? [true, false] : [false]);
  assert.equal(checks.at(-1).run, finalRun);
  assert.ok(checks.every(check => check.revision === f.head));
  assert.equal(f.git('status', '--porcelain', '--untracked-files=all'), '');
  assert.equal(f.git('rev-parse', 'HEAD').trim(), f.head);
  if (real) {
    t.diagnostic(JSON.stringify({
      provider, boundary, termination: 'SIGKILL', resumeStatuses: resumed.map(result => result.code),
      starts: f.workers().length, verificationRuns: checks.length, resumedOriginalEvidence: true,
      unchangedHead: true, additionalDecisions: 0, residualWorkers: 0,
      stdoutGateAfterSession: boundary === 'worker',
    }));
  }
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' an observation alone never completes, dispatches repair or repeats verification', async t => {
    const f = fixture(t, provider, 'observation', false);
    killed(await f.launch('run', { fault: 'observation' }).result, 'observation');
    const prior = state(f.records);
    assert.equal(prior.seals.length, 1);
    assert.equal(prior.verifications.length, 0);
    assert.equal(f.checks().length, 1);
    assert.equal(prior.seals[0].data.attempt, prior.actions[0].attempt.id);
    assert.equal(prior.seals[0].data.head, f.head);
    assert.equal(f.checks()[0].run, prior.actions[0].id);
    for (let i = 0; i < 2; i++) {
      const result = await f.launch('resume').result;
      assert.equal(result.code, 1, result.stderr);
      const status = JSON.parse(result.stdout);
      assert.equal(status.state, 'needs_input');
      assert.equal(status.reason, 'validation_failed');
    }
    const final = state(f.records);
    assert.deepEqual(final.actions, prior.actions);
    same(prior.summary, final.summary);
    assert.deepEqual(final.seals, prior.seals);
    assert.deepEqual(final.verifications, []);
    assert.deepEqual(final.repairs, []);
    assert.equal(f.workers().length, 0);
    assert.equal(f.checks().length, 1);
  });

  for (const damage of ['missing', 'changed', 'other attempt', 'changed HEAD']) {
    test(provider + ' refuses to run again after a confirmed turn with ' + damage, async t => {
      const f = fixture(t, provider, 'turn-confirmed', false);
      killed(await f.launch('run', { fault: 'turn-confirmed' }).result, 'turn-confirmed');
      const prior = state(f.records);
      const turn = prior.turns[0];
      const file = path.join(f.records, turn.filename);
      if (damage === 'missing') fs.unlinkSync(file);
      if (damage === 'changed') fs.appendFileSync(file, ' '); // Same JSON, different confirmed digest.
      if (damage === 'other attempt') fs.writeFileSync(file, JSON.stringify({ ...turn.data, attempt: 'unrelated' }));
      if (damage === 'changed HEAD') f.git('commit', '--allow-empty', '-qm', 'New checkout revision');
      const result = await f.launch('resume').result;
      assert.equal(result.code, 1, result.stderr);
      const { state: status, reason } = JSON.parse(result.stdout);
      assert.equal(status, 'needs_input');
      assert.equal(reason, damage === 'missing' ? 'unknown_delivery' : 'validation_failed');
      assert.deepEqual(state(f.records).actions, prior.actions);
      assert.equal(f.workers().length, 1);
      assert.deepEqual(f.checks(), []);
    });
  }

  for (const boundary of [...scenarios, 'turn-saved', 'turn-confirmed']) {
    test(provider + ' double recovers once at ' + boundary, t => exercise(t, provider, boundary));
  }
}
for (const boundary of scenarios) {
  test('authenticated Codex restores the original task at ' + boundary,
    { skip: !authenticatedCodex, timeout: 240_000 }, t => exercise(t, 'codex', boundary, true));
}

async function until(read, ms, explanation) {
  const end = performance.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (performance.now() >= end) assert.fail(explanation);
    await delay(15);
  }
}

function fixture(t, provider, boundary, real) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-recovery-')));
  const workspace = path.join(directory, 'project');
  const records = path.join(directory, 'records');
  const bin = path.join(directory, 'bin');
  const home = path.join(directory, 'home');
  for (const folder of [workspace, records, bin, home]) fs.mkdirSync(folder, { mode: 0o700 });
  const workerLog = path.join(directory, 'workers.ndjson');
  const validatorLog = path.join(directory, 'validator.ndjson');
  const gate = path.join(directory, 'release');
  const valid = path.join(directory, 'validator');
  const children = [];
  const timeout = real ? 90 : 12;
  const repair = ['observation', 'verification', 'assignment'].includes(boundary);
  const stage = repair ? 'repair' : 'work';
  const env = {
    PATH: [bin, process.env.PATH].filter(Boolean).join(path.delimiter),
    HOME: real ? process.env.HOME : home, LANG: 'C.UTF-8', TZ: 'UTC',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '',
    WORKRELAY_RECOVERY_WORKERS: workerLog, WORKRELAY_RECOVERY_VALIDATOR: validatorLog,
    WORKRELAY_RECOVERY_STAGE: stage,
    ...(boundary === 'worker' ? { WORKRELAY_RECOVERY_GATE: gate } : {}),
    ...(real && process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}),
  };
  if (real) {
    assert.ok(path.isAbsolute(authenticatedCodex), 'Opt in with an absolute Codex executable path');
    fs.accessSync(authenticatedCodex, fs.constants.X_OK);
    env.WORKRELAY_RECOVERY_CODEX = authenticatedCodex;
  }
  const codex = !real ? providerDouble : boundary === 'worker' ? gatedCodex : codexWrapper;
  fs.writeFileSync(path.join(bin, 'codex'), codex, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'claude'), providerDouble, { mode: 0o700 });
  fs.writeFileSync(valid, validator, { mode: 0o700 });
  t.after(async () => {
    fs.writeFileSync(gate, '');
    for (const { child } of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
    // If a fault detached a still-running watcher, use its own private
    // cancellation fence. Do not signal a PID copied from a previous run.
    const names = fs.readdirSync(records);
    const grants = names.filter(name => name.endsWith('.launch.json'));
    const pending = grants.filter(name => !names.includes(name.replace(/\.launch\.json$/, '.finished.json')));
    for (const grant of pending) {
      const raw = fs.readFileSync(path.join(records, grant));
      const cancel = grant.replace(/\.launch\.json$/, '.cancel.json');
      if (!fs.existsSync(path.join(records, cancel))) {
        try {
          fs.writeFileSync(path.join(records, cancel), JSON.stringify({
            schemaVersion: 1, launch: createHash('sha256').update(raw).digest('hex'),
          }) + '\n', { mode: 0o600, flag: 'wx' });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    }
    for (let index = 0; pending.length && index < 100; index++) {
      if (pending.every(name => fs.existsSync(path.join(records, name.replace(/\.launch\.json$/, '.finished.json'))))) break;
      await delay(25);
    }
    await Promise.allSettled(children.map(result => result.result));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const sync = (command, args, cwd = workspace) => {
    const result = spawnSync(command, args, { env, cwd, encoding: 'utf8', timeout: 10_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  };
  const git = (...args) => sync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=WorkRelay Test',
    '-c', 'user.email=test@example.invalid', ...args]);
  git('init', '-qb', 'topic');
  fs.writeFileSync(path.join(workspace, 'report.txt'), 'Existing synthetic report. No changes needed.\n');
  git('add', 'report.txt');
  git('commit', '-qm', 'Synthetic report');
  const head = git('rev-parse', 'HEAD').trim();
  const write = (name, value) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode: 0o600 });
    return file;
  };
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'supervisor-recovery', version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'fixture worker', verifier: 'separate fixture check' },
    verification: [{ method: 'Inspect existing report', outcome: 'Report contains the existing sentence' }],
  });
  const request = write('request.txt', 'Complete the test turn without editing any files or running tools. ' +
    'The checked-in report already satisfies the task. If the initial fixture check reports a failure, ' +
    'make no edits and leave it to the next independent check. Reply only WORKRELAY_DONE.\n');
  const criteria = write('criteria.json', [
    { id: 'scope', kind: 'scope', required: true, method: 'Inspect existing scope', outcome: 'Keep all files unchanged' },
  ]);
  const notes = write('notes.json', {
    task, decisions: [], remaining: [], failures: [], additionalRequirements: [],
    lastCheck: 'No checks yet.', lastRun: null, nextAction: 'Run the approved task.',
  });
  const issue = path.join(records, task + '.intake.json');
  sync(process.execPath, [bundle, 'manage', 'prepare', '--profile', profile, '--task', task,
    '--file', request, '--criteria', criteria, '--record', '--target', 'fixture/report', '--base', 'main']);
  sync(process.execPath, [bundle, 'manage', 'save', '--intake', issue, '--request', request, '--notes', notes]);

  function launch(mode, { fault, access = 'allowed', wait } = {}) {
    const args = [bundle, 'supervise', mode, '--intake', issue, '--request', request, '--provider', provider,
      '--validator', valid, '--access', access, '--timeout', String(timeout), '--live-verification=off', '--repair-guidance', 'none'];
    if (repair) args.push('--verify-first');
    if (wait) args.push('--wait', wait, '--decision', 'd1');
    const child = spawn(process.execPath, args, {
      cwd: directory, env: { ...env, ...(fault ? { WORKRELAY_RECOVERY_FAULT: fault } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '', expired = false;
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { expired = true; child.kill('SIGKILL'); }, (timeout + 15) * 1000);
    const result = once(child, 'close').then(([code, signal]) => {
      assert.equal(expired, false, 'Supervisor fixture exceeded its subprocess timeout');
      return { code, signal, stdout, stderr };
    }).finally(() => clearTimeout(timer));
    children.push({ child, result });
    return { child, result };
  }
  return {
    status: () => JSON.parse(sync(process.execPath, [bundle, 'supervise', 'status', '--intake', issue])),
    git, head, repair, records, launch, release: () => fs.writeFileSync(gate, ''),
    workers: () => entries(workerLog), checks: () => entries(validatorLog),
  };
}
