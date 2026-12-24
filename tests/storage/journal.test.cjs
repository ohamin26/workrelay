'use strict';

const assert = require('node:assert/strict');
const { fork, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const runtime = path.resolve(
  process.env.WORKRELAY_JOURNAL_RUNTIME || path.join(__dirname, '../../.candidate/common/journal.cjs'),
);
const journal = require(runtime);
const cli = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const child = path.join(__dirname, 'journal-child.cjs');
const digest = raw => createHash('sha256').update(raw).digest('hex');
const target = { planSha256: 'b'.repeat(64), revision: 'c'.repeat(40) };
const seed = { slot: 'repair-first', kind: 'repair', target, retryOf: null };
const allow = () => true;

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-journal-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const records = path.join(root, 'records');
  fs.mkdirSync(records, { mode: 0o700 });
  const key = { records, task: 'journal-test', intakeSha256: 'a'.repeat(64) };
  const file = name => path.join(records, key.task + '.' + name);
  const init = extra => journal.startJournal({ ...key, executionSha256: 'd'.repeat(64), ...extra });
  const snapshot = () => Object.fromEntries(fs.readdirSync(records).sort().map(name => {
    const absolute = path.join(records, name);
    return [name, [fs.statSync(absolute).ino, fs.statSync(absolute).mode & 0o777, fs.readFileSync(absolute, 'utf8')]];
  }));
  return { root, key, file, init, snapshot };
}

function outcome(status = 'success') {
  return { status, evidenceSha256: 'e'.repeat(64) };
}

async function approvalWait(run) {
  const wait = await journal.beginWait(run, seed);
  return { waitingId: wait.id, decisionId: 'review-approved', target };
}

async function openChild(t, action, stop) {
  const process = fork(child, [runtime, action, ...(stop ? [stop] : [])], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exit = once(process, 'exit');
  t.after(() => { if (process.exitCode === null && process.signalCode === null) process.kill('SIGKILL'); });
  assert.deepEqual((await once(process, 'message'))[0], { ready: true });
  return {
    exit,
    send(run, input) {
      const reply = stop && action !== 'start' ? undefined : once(process, 'message').then(([message]) => message);
      process.send({ run, input });
      return reply;
    },
  };
}

function createDirectProfile(f) {
  const profile = path.join(f.root, 'profile.json');
  const request = path.join(f.root, 'request.md');
  fs.writeFileSync(request, 'Private original request. 한글\n', { mode: 0o600 });
  fs.writeFileSync(profile, JSON.stringify({
    schemaVersion: 1, id: 'local-native', version: '1.0', sources: ['file'],
    workspace: { mode: 'directory', path: f.root }, recordsDir: f.key.records,
    roles: { implementer: 'Implement', verifier: 'Independently verify' },
    verification: [{ method: 'Inspect the patch', outcome: 'Check expected result' }],
  }), { mode: 0o600 });
  return ['--profile', profile, '--task', f.key.task, '--file', request];
}

function callCli(command, args) {
  const result = spawnSync(process.execPath, [cli, command, ...args], {
    encoding: 'utf8', timeout: 15_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test('rejects activation on a prepared direct task without touching any of its bytes or inodes', async t => {
  const f = fixture(t);
  const flags = createDirectProfile(f);
  assert.equal(callCli('intake', [...flags, '--record']).status, 0);
  const before = f.snapshot();
  await assert.rejects(f.init(), /existing records/);
  assert.deepEqual(f.snapshot(), before);
  // The direct intake remains usable after refusal.
  const route = callCli('route', ['--intake', f.file('intake.json')]);
  assert.equal(route.status, 0, route.stderr);
});

for (const order of ['direct-first', 'journal-first']) {
  test(`direct intake and journal initialization race on the same create-only intake directory entry (${order})`, async t => {
    const f = fixture(t);
    const flags = createDirectProfile(f);
    const preview = callCli('intake', flags);
    assert.equal(preview.status, 0, preview.stderr);
    const start = { ...f.key, intakeSha256: digest(preview.stdout), executionSha256: 'd'.repeat(64) };
    const worker = await openChild(t, 'start', order);
    const result = await worker.send(start, [cli, 'intake', ...flags, '--record']);
    assert.deepEqual(await worker.exit, [0, null]);
    assert.equal(result.direct.signal, null);
    if (order === 'direct-first') {
      assert.equal(result.direct.code, 0);
      assert.match(result.error, /already exists/);
      assert.equal(fs.readFileSync(f.file('intake.json'), 'utf8'), preview.stdout);
      assert.equal(fs.existsSync(f.file('journal.json')), false);
    } else {
      assert.equal(result.direct.code, 73);
      assert.deepEqual(journal.readJournal(start).run, result.value);
    }
  });
}

test('private guard blocks the direct commands while approval waits and delivery is unconfirmed', async t => {
  const f = fixture(t);
  const flags = createDirectProfile(f);
  const preview = callCli('intake', flags);
  assert.equal(preview.status, 0, preview.stderr);
  const run = await f.init({ intake: preview.stdout, intakeSha256: digest(preview.stdout) });
  assert.equal(journal.readJournal(run).intake, preview.stdout);
  assert.match(fs.readFileSync(f.file('intake.json'), 'utf8'), /workrelay-task-journal/);
  const input = await approvalWait(run);

  function checkDirect() {
    const before = f.snapshot();
    assert.equal(callCli('intake', [...flags, '--record']).status, 73);
    for (const [command, flags] of [
      ['route', []], ['verify', ['current']], ['checkpoint', ['resume']],
    ]) {
      const direct = callCli(command, [...flags, '--intake', f.file('intake.json')]);
      assert.equal(direct.status, 64, direct.stdout);
    }
    // The supervisor recognizes the guard and can inspect it without writing.
    const status = callCli('supervise', ['status', '--intake', f.file('intake.json')]);
    assert.deepEqual([status.status, JSON.parse(status.stdout), status.stderr], [0, { state: 'idle' }, '']);
    assert.deepEqual(f.snapshot(), before);
    for (const [name, entry] of Object.entries(before)) {
      assert.equal(entry[1], 0o600, name);
      assert.doesNotMatch(entry[2], /Private original request/);
    }
  }

  checkDirect();
  const action = await journal.acceptDecision(run, input, allow);
  await journal.recordAttempt(run, action.id, allow);
  checkDirect();
});

test('approval requires the same task, wait, target, decision, and live authority', async t => {
  const f = fixture(t);
  const run = await f.init();
  const otherDirectory = path.join(f.root, 'other-task');
  fs.mkdirSync(otherDirectory, { mode: 0o700 });
  const otherRun = await journal.startJournal({
    ...f.key, records: otherDirectory, task: 'another-task', executionSha256: 'd'.repeat(64),
  });
  const input = await approvalWait(run);
  await approvalWait(otherRun);
  const before = f.snapshot();
  await assert.rejects(journal.acceptDecision(otherRun, input, allow), /pending target/);
  await assert.rejects(journal.acceptDecision(run, { ...input, target: { ...target, revision: '9'.repeat(40) } }, allow),
    /pending target/);
  await assert.rejects(journal.acceptDecision(run, { ...input, target: { ...target, planSha256: '9'.repeat(64) } }, allow),
    /pending target/);
  await assert.rejects(journal.acceptDecision(run, input, () => false), /no longer authorized/);
  await assert.rejects(journal.reserveAction(run, { ...seed, slot: 'different-slot' }, allow), /explicit approval/);
  assert.deepEqual(f.snapshot(), before);
  const action = await journal.acceptDecision(run, input, (verifiedTarget, approval, context) => {
    assert.deepEqual(verifiedTarget, target);
    assert.equal(approval.decisionId, input.decisionId);
    assert.equal(context.runId, run.runId);
    assert.equal(context.executionSha256, 'd'.repeat(64));
    return true;
  });
  const committed = f.snapshot();
  assert.deepEqual(await journal.acceptDecision(run, input, allow), action);
  await assert.rejects(journal.acceptDecision(run, { ...input, decisionId: 'different-decision' }, allow), /already has a decision/);
  await assert.rejects(journal.recordAttempt(run, action.id, () => false), /no longer authorized/);
  assert.deepEqual(f.snapshot(), committed);
  const nextWait = await journal.beginWait(run, { ...seed, slot: 'next-wait' });
  const next = { ...input, waitingId: nextWait.id };
  await assert.rejects(journal.acceptDecision(run, next, allow), /Duplicate decision ID/);
  const nextAction = await journal.acceptDecision(run, { ...next, decisionId: 'next-approval' }, allow);
  assert.notEqual(nextAction.id, action.id);
});

for (const point of ['before', 'after']) {
  test(`SIGKILL ${point} approval commit preserves the pending wait or a complete, reusable decision and action`, async t => {
    const f = fixture(t);
    const run = await f.init();
    const input = await approvalWait(run);
    const worker = await openChild(t, 'accept', point);
    worker.send(run, input);
    assert.deepEqual(await worker.exit, [null, 'SIGKILL']);
    const state = journal.readJournal(f.key);
    assert.deepEqual(state.run, run);
    assert.equal(state.waits[0].id, input.waitingId);
    assert.equal(state.actions.length, point === 'before' ? 0 : 1);
    const action = await journal.acceptDecision(run, input, allow);
    if (point === 'after') assert.deepEqual(state.actions[0], action);
    assert.deepEqual(action.approval, { waitingId: input.waitingId, decisionId: input.decisionId });
    assert.deepEqual(await journal.acceptDecision(run, input, allow), action);
    assert.equal(journal.readJournal(f.key).actions.length, 1);
  });
}

test('two processes resuming the same approval and action reserve one ID and claim delivery once', async t => {
  const f = fixture(t);
  const run = await f.init();
  const approval = await approvalWait(run);
  const approvers = await Promise.all([openChild(t, 'accept'), openChild(t, 'accept')]);
  const decisions = await Promise.all(approvers.map(worker => worker.send(run, approval)));
  const state = journal.readJournal(f.key);
  assert.equal(state.actions.length, 1);
  const action = state.actions[0];
  for (const result of decisions) {
    if (result.value) assert.deepEqual(result.value, action);
    else assert.equal(result.code, 'ERR_WORKRELAY_LOCK_BUSY');
  }
  const dispatchers = await Promise.all([openChild(t, 'attempt'), openChild(t, 'attempt')]);
  const claims = await Promise.all(dispatchers.map(worker => worker.send(run, action.id)));
  const owners = claims.filter(item => item.value);
  assert.equal(owners.length, 1);
  assert.deepEqual(journal.readJournal(f.key).actions[0].attempt, owners[0].value);
  const losingClaim = claims.find(item => !item.value);
  assert.ok(losingClaim.code === 'ERR_WORKRELAY_LOCK_BUSY' || /already been attempted/.test(losingClaim.error));
  await assert.rejects(journal.recordAttempt(run, action.id, allow), /already been attempted/);
  await Promise.all([...approvers, ...dispatchers].map(worker => worker.exit));
});

test('unconfirmed delivery cannot reserve a retry and a confirmed failure permits one retry', async t => {
  const f = fixture(t);
  const run = await f.init();
  const action = await journal.reserveAction(run, seed, allow);
  assert.deepEqual(await journal.reserveAction(run, seed, allow), action);
  const retry = { ...seed, slot: 'retry-first', retryOf: action.id };
  const attempt = await journal.recordAttempt(run, action.id, allow);
  await assert.rejects(journal.reserveAction(run, retry, allow), /requires confirmed failure/);
  await assert.rejects(journal.confirmAttempt(run, action.id, action.id, outcome()), /does not match the recorded attempt/);
  const failed = await journal.confirmAttempt(run, action.id, attempt.id, outcome('failure'));
  const before = f.snapshot();
  assert.deepEqual(await journal.confirmAttempt(run, action.id, attempt.id, outcome('failure')), failed);
  assert.deepEqual(f.snapshot(), before);
  await assert.rejects(journal.confirmAttempt(run, action.id, attempt.id, outcome()), /different result/);
  const reservedRetry = await journal.reserveAction(run, retry, allow);
  assert.notEqual(reservedRetry.id, action.id);
  assert.deepEqual(await journal.reserveAction(run, retry, allow), reservedRetry);
  await assert.rejects(journal.reserveAction(run, { ...retry, slot: 'retry-again' }, allow), /Duplicate retry/);
  assert.equal(journal.readJournal(run).actions.length, 2);
});

test('SIGKILL after fsync of an unconfirmed attempt prevents a second delivery', async t => {
  const f = fixture(t);
  const run = await f.init();
  const action = await journal.reserveAction(run, seed, allow);
  const worker = await openChild(t, 'attempt', 'after');
  worker.send(run, action.id);
  assert.deepEqual(await worker.exit, [null, 'SIGKILL']);
  const persisted = journal.readJournal(run).actions[0].attempt;
  assert.equal(typeof persisted.id, 'string');
  assert.equal(persisted.result, null);
  await assert.rejects(journal.recordAttempt(run, action.id, allow), /already been attempted/);
});

test('missing, linked, or inconsistent records stop existing actions instead of resetting the task', async t => {
  const f = fixture(t);
  const run = await f.init();
  const action = await journal.reserveAction(run, seed, allow);
  await journal.recordAttempt(run, action.id, allow);
  fs.linkSync(f.file('journal.json'), path.join(f.root, 'extra-link'));
  assert.throws(() => journal.readJournal(run), /must have a single link/);
  fs.unlinkSync(path.join(f.root, 'extra-link'));
  const raw = fs.readFileSync(f.file('journal.json'), 'utf8');
  fs.writeFileSync(f.file('journal.json'), raw.replace(/"guardSha256":"[a-f0-9]+"/, '"guardSha256":"invalid"'));
  await assert.rejects(journal.recordAttempt(run, action.id, allow), /does not match the guard/);
  fs.unlinkSync(f.file('journal.json'));
  await assert.rejects(f.init(), /existing records/);
  await assert.rejects(journal.recordAttempt(run, action.id, allow), /ENOENT|Cannot read/);
});
