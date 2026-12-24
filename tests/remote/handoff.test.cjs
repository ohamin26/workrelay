'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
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

const task = 'review-report';
const prUrl = 'https://github.com/' + target + '/pull/42';
const title = 'Deliver reviewed report';
const body = 'Reviewed public PR body.\n';
const source = 'Private report for an independent reviewer. 한글\n';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

function fixture(t) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-handoff-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const checkout = path.join(directory, 'checkout with spaces');
  const records = path.join(directory, 'private records');
  const bin = path.join(directory, 'bin');
  for (const folder of [bin, records, checkout]) fs.mkdirSync(folder, { mode: 0o700 });
  const recordPath = name => path.join(records, name);
  const remoteFile = path.join(directory, 'remote.json');
  const callsFile = path.join(directory, 'calls');
  const blockedTools = path.join(directory, 'blocked-tools');
  const env = {
    HOME: directory, PATH: bin, LC_ALL: 'C', TZ: 'UTC', GIT_ALLOW_PROTOCOL: '',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    WORKRELAY_HANDOFF_REMOTE: remoteFile, WORKRELAY_HANDOFF_CALLS: callsFile,
    WORKRELAY_HANDOFF_BLOCKED_TOOLS: blockedTools,
  };
  const gitPath = process.env.PATH.split(path.delimiter).filter(part => path.isAbsolute(part))
    .map(part => path.join(part, 'git')).find(file => {
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    });
  assert.ok(gitPath, 'Git is required for this fixture.');
  fs.symlinkSync(fs.realpathSync(gitPath), path.join(bin, 'git'));
  const write = (filename, data, mode = 0o600) => {
    const file = path.join(directory, filename);
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data) + '\n', { mode });
    return file;
  };
  write('bin/gh', '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' +
    quote(path.join(__dirname, 'handoff-gh.cjs')) + ' "$@"\n', 0o700);
  for (const name of ['codex', 'claude', 'curl', 'wget', 'ssh', 'ruby']) {
    write('bin/' + name, '#!/bin/sh\nprintf "%s\\n" ' + quote(name) +
      ' >> "$WORKRELAY_HANDOFF_BLOCKED_TOOLS"\nexit 93\n', 0o700);
  }
  function execute(program, args, extra = {}) {
    const result = spawnSync(program, args, { cwd: checkout, env: { ...env, ...extra },
      encoding: 'utf8', timeout: 30_000 });
    assert.ifError(result.error);
    assert.equal(fs.existsSync(blockedTools), false, 'The fixture used a forbidden tool.');
    return result;
  }
  function checked(result) {
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(result.stderr, '');
    return result.stdout.trimEnd();
  }
  function git(...args) {
    return checked(execute('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
      '-c', 'user.email=fixture@example.invalid', ...args]));
  }
  git('init', '-qb', base);
  git('commit', '--allow-empty', '-qm', 'Base');
  const baseSha = git('rev-parse', 'HEAD');
  git('switch', '-qc', branch);
  git('commit', '--allow-empty', '-qm', 'Verified report');
  git('remote', 'add', 'origin', 'https://github.com/' + target + '.git');
  const head = git('rev-parse', 'HEAD');
  const refs = git('for-each-ref');
  const profile = write('profile.json', {
    schemaVersion: 1, id: task, version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: checkout }, recordsDir: records,
    roles: { implementer: 'fixture writer', verifier: 'fixture reviewer' },
    verification: [{ method: 'Read report', outcome: 'Report content verified' }],
  });
  const request = write('request.txt', source);
  const criteria = write('criteria.json', [
    { id: 'scope', kind: 'scope', required: true, method: 'Check scope', outcome: 'Only the request was implemented' },
  ]);
  const prepared = JSON.parse(checked(execute(process.execPath, [candidate, 'manage', 'prepare',
    '--profile', profile, '--task', task, '--file', request, '--criteria', criteria, '--record',
    '--target', target, '--base', base])));
  const selection = ['--intake', prepared.intake];
  const clock = path.join(__dirname, '../verification/guard.cjs');
  function verify(run, time) {
    const results = write('checks.json', {
      planSha256: prepared.plan.planSha256, revision: head, state: 'completed', nextAction: '',
      checks: ['profile-1', 'scope'].map(id => ({ id, status: 'pass', evidence: 'Independent fixture observation.' })),
    });
    checked(execute(process.execPath, ['--require', clock, candidate, 'verify', 'record',
      ...selection, '--run', run, '--results', results], { WORKRELAY_TEST_VERIFICATION_EPOCH: String(time) }));
  }
  verify('full-review', 1767225600);
  const publication = ['--publish', '--title', title, '--body-file', write('reviewed.md', body)];
  write('remote.json', {
    target, branch, base, head, baseSha, prUrl, title, body,
    attempt: recordPath(attempt), pin: recordPath(pin), exists: false, canPush: true,
  });
  const state = () => JSON.parse(fs.readFileSync(remoteFile, 'utf8'));
  const configure = changes => write('remote.json', { ...state(), ...changes });
  const requests = () => fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n') : [];
  const snapshot = () => Object.fromEntries(fs.readdirSync(records).sort().map(name => {
    const file = recordPath(name);
    return [name, { mode: fs.statSync(file).mode & 0o777, bytes: fs.readFileSync(file, 'utf8') }];
  }));
  function attemptRecord() {
    const { mode, bytes } = snapshot()[attempt];
    return { mode, digest: digest(bytes), content: JSON.parse(bytes) };
  }
  function step(extra = [], { run = 'full-review', fault } = {}) {
    const before = snapshot();
    const previousCalls = requests().length;
    const entry = fault ?? [candidate, 'handoff'];
    const result = execute(process.execPath, [...entry, ...selection, '--run', run, '--checkout', checkout,
      '--branch', branch, ...extra]);
    assert.equal(result.signal, fault ? 'SIGKILL' : null);
    assert.doesNotMatch(result.stderr + result.stdout, /Private report for an independent reviewer|Private mock failure/);
    assert.equal((result.stderr + result.stdout).includes(directory), false);
    assert.equal(git('for-each-ref'), refs, 'Handoff changed local Git refs.');
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Handoff changed the checkout.');
    const after = snapshot();
    const added = Object.keys(after).filter(name => !Object.hasOwn(before, name)).map(name => [name, {
      mode: after[name].mode, record: name.endsWith('.json') ? JSON.parse(after[name].bytes) : null,
    }]);
    return {
      code: result.status, signal: result.signal, stdout: result.stdout, stderr: result.stderr,
      added: Object.fromEntries(added), removed: Object.keys(before).filter(name => !Object.hasOwn(after, name)),
      modified: Object.keys(before).filter(name => Object.hasOwn(after, name) &&
        (before[name].bytes !== after[name].bytes || before[name].mode !== after[name].mode)),
      requests: requests().slice(previousCalls),
    };
  }
  return { head, prUrl, configure, step, publication, verify, attemptRecord, state, recordPath };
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
  if (name) {
    const record = step.added[name];
    assert.ok(record, 'Missing expected handoff receipt.');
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

test('direct handoff is read-only by default, private on confirmation and idempotent', t => {
  const f = fixture(t);
  const missing = f.step();
  f.configure({ exists: true, canPush: false });
  const confirmed = f.step();
  const repeated = f.step();
  assert.equal(missing.code, 1);
  assert.deepEqual(JSON.parse(missing.stdout), { status: 'no_pr' });
  assert.deepEqual(remoteEffects(missing).added, []);
  assertConfirmed(confirmed, f, originalReceipt, 'full-review');
  assert.deepEqual(remoteEffects(confirmed).added, requiredRecords);
  assertConfirmed(repeated, f);
  assert.deepEqual(remoteEffects(repeated).added, []);
  for (const step of [missing, confirmed, repeated]) assert.deepEqual(remoteEffects(step).writes, []);
});

test('missing publication authority and a read-only request never write to GitHub', t => {
  const f = fixture(t);
  f.configure({ canPush: false });
  for (const step of [f.step(), f.step(f.publication)]) {
    assert.notEqual(step.code, 0);
    assert.deepEqual(remoteEffects(step).writes, []);
    assert.deepEqual(remoteEffects(step).added, []);
  }
});

test('lost create response with stale listing neither retries a POST nor records false success', t => {
  const f = fixture(t);
  f.configure({ lostResponse: true, hidden: true });
  const first = f.step(f.publication);
  const initialAttempt = f.attemptRecord();
  const updatedPublication = [...f.publication];
  updatedPublication[2] = 'Changed reviewed title';
  const changedTitle = f.step(updatedPublication);
  f.verify('later-pass', 1767225601);
  const changedRun = f.step(updatedPublication, { run: 'later-pass' });
  f.configure({ hidden: false });
  const confirmed = f.step([], { run: 'later-pass' });
  const repeated = f.step([], { run: 'later-pass' });
  for (const step of [first, changedTitle, changedRun]) assertPending(step);
  assert.ok(remoteEffects(first).added.includes(attempt));
  assert.deepEqual(remoteEffects(first).writes, [create]);
  for (const step of [changedTitle, changedRun, confirmed, repeated]) assert.deepEqual(remoteEffects(step).writes, []);
  assertConfirmed(confirmed, f, currentReceipt, 'later-pass');
  assertConfirmed(repeated, f);
  assert.ok(remoteEffects(confirmed).added.includes(currentReceipt));
  assert.deepEqual(remoteEffects(repeated).added, []);
  assert.equal(f.state().exists, true);
  assertAttempt(initialAttempt, f.attemptRecord());
  const result = compare({
    'delayed-pr': {
      posts: [first, changedTitle, changedRun, confirmed, repeated]
        .flatMap(step => remoteEffects(step).writes).filter(operation => operation === create).length,
      receiptsBeforeConfirmation: [first, changedTitle, changedRun]
        .filter(step => [currentReceipt, originalReceipt].some(name => step.added[name])).length,
      receipts: [confirmed, repeated].filter(step => step.added[currentReceipt]).length,
    },
  }, 7);
  assert.equal(result.recover.find(row => row.id === 'delayed-pr').result, 'pass');
});

test('publication refuses a version-two pin whose stored attempt was replaced', t => {
  const f = fixture(t);
  f.configure({ lostResponse: true, hidden: true });
  const first = f.step(f.publication);
  assertPending(first);
  assert.deepEqual(remoteEffects(first).writes, [create]);
  const filename = f.recordPath(attempt);
  const value = JSON.parse(fs.readFileSync(filename, 'utf8'));
  fs.writeFileSync(filename, JSON.stringify({ ...value, payloadSha256: 'a'.repeat(64) }) + '\n');
  f.configure({ hidden: false });
  for (const step of [f.step(), f.step(f.publication)]) {
    assert.equal(step.code, 73);
    assert.match(step.stderr, /pin conflicts/i);
    assert.deepEqual(step.requests, []);
    assert.deepEqual(remoteEffects(step).added, []);
    assert.deepEqual(step.modified, []);
    assert.deepEqual(step.removed, []);
  }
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
    const f = fixture(t);
    const interrupted = f.step(f.publication, { fault: [faultDriver(t), boundary] });
    const sent = boundary === 'after-post';
    assert.equal(interrupted.signal, 'SIGKILL');
    assert.equal(f.state().exists, sent);
    assert.deepEqual(remoteEffects(interrupted).writes, sent ? [create] : []);
    assert.deepEqual(remoteEffects(interrupted).added, [pin, attempt].sort());
    assert.deepEqual(interrupted.removed, []);
    assert.deepEqual(interrupted.modified, []);
    const initialAttempt = f.attemptRecord();
    const readOnly = f.step();
    const explicitRetry = f.step(f.publication);
    for (const step of [readOnly, explicitRetry]) assert.deepEqual(remoteEffects(step).writes, []);
    assertAttempt(initialAttempt, f.attemptRecord());
    if (sent) {
      assertConfirmed(readOnly, f, originalReceipt, 'full-review');
      assert.ok(readOnly.added[originalReceipt]);
      assertConfirmed(explicitRetry, f);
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
