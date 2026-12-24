'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture: supervise } = require('../supervision/integration-fixture.cjs');
const { pack } = require('../../scripts/pack-candidates.cjs');
const { assertIsolated, buildPackage, executable, installed, inventory, mkdir, scratch, unpack } =
  require('./install-support.cjs');

const runtime = process.env.WORKRELAY_QUALIFICATION_RUNTIME ||
  path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const target = 'example/report';
const branch = 'work/report';
const prUrl = `https://github.com/${target}/pull/42`;
const create = `POST repos/${target}/pulls`;
const put = `PUT repos/${target}/pulls/42/merge`;
const task = 'supervisor-integration';
const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";

function remoteFixture(t, { active = runtime, verifyFirst = false } = {}) {
  const f = supervise(t, verifyFirst ? 'verify-first' : 'pass', active);
  const root = path.dirname(f.workspace);
  const records = path.join(root, 'records');
  const bin = path.join(root, 'bin');
  const intake = path.join(records, task + '.intake.json');
  const remote = path.join(root, 'remote.json');
  const callsFile = path.join(root, 'remote.calls');
  const record = suffix => path.join(records, task + '.' + suffix);
  const script = path.join(bin, 'gh');
  fs.writeFileSync(script, '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' +
    quote(path.join(__dirname, 'finish-gh.cjs')) + ' "$@"\n', { mode: 0o700 });
  fs.symlinkSync(executable('git'), path.join(bin, 'git'));
  const draft = path.join(root, 'reviewed.md');
  const title = 'Approved qualification report';
  const body = 'Reviewed report for publication.\n';
  fs.writeFileSync(draft, body, { mode: 0o600 });
  f.git('switch', '-qc', branch);
  f.git('commit', '--allow-empty', '-qm', 'Qualified report');
  f.git('remote', 'add', 'origin', 'https://github.com/' + target + '.git');
  const head = f.git('rev-parse', 'HEAD').trim();
  const mergeSha = 'd'.repeat(40);
  const state = () => JSON.parse(fs.readFileSync(remote, 'utf8'));
  const encode = data => JSON.stringify(data) + '\n';
  fs.writeFileSync(remote, encode({
    target, branch, prUrl, head, baseSha: f.head, mergeSha, mode: 'missing', canPush: true, title, body,
    publishAttempt: record('publish-attempt.json'), mergeAttempt: record('merge-attempt.json'),
  }), { mode: 0o600 });
  const configure = values => fs.writeFileSync(remote, encode({ ...state(), ...values }));
  const calls = () => fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n') : [];
  const mutations = () => calls().filter(request => request === create || request === put);
  const refs = f.git('for-each-ref');
  const approval = ['--approve-pr', prUrl, '--approve-head', head];
  const publication = ['--publish', '--title', title, '--body-file', draft];
  const cli = (command, run, extra = [], install = { cli: active, home: root }) => {
    const result = spawnSync(process.execPath, [install.cli, command, '--intake', intake, '--run', run,
      '--checkout', f.workspace, '--branch', branch, ...extra], {
      env: { PATH: bin, HOME: install.home, LC_ALL: 'C', NODE_OPTIONS: '--no-global-search-paths',
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
        QUALIFICATION_REMOTE: remote, QUALIFICATION_CALLS: callsFile },
      cwd: f.workspace, encoding: 'utf8', timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(result.stdout + result.stderr, /private fixture transport|Private supervision fixture/);
    assert.equal(f.git('for-each-ref'), refs, 'The mocked publication path changed local refs.');
    return { ...result, data: result.stdout ? JSON.parse(result.stdout) : null };
  };
  const finish = (run, provider, extra = []) => cli('finish', run, ['--provider', provider, ...extra]);
  const tamper = (suffix, change, fn) => {
    const file = record(suffix);
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, encode(change(JSON.parse(original))));
    try { fn(); } finally { fs.writeFileSync(file, original); }
  };
  const run = (provider, access = 'allowed', mode = 'off', operation = 'run') => f.cli(...f.argv(operation, provider,
    ['--live-verification=' + mode, ...(verifyFirst ? ['--verify-first'] : [])], 20, access));
  return { ...f, run, record, state, configure, calls, mutations, approval, publication, cli, finish, tamper,
    head, mergeSha, intake };
}

function installRuntime(root, archive, directory, host, packageName) {
  const home = mkdir(path.join(root, directory));
  const packageDirectory = unpack(archive, path.join(home, 'staged'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(packageDirectory, 'package.json'))).name, packageName);
  assertIsolated(home);
  const result = spawnSync(process.execPath, [path.join(packageDirectory, 'bin/workrelay.cjs'), 'init', '--agent', host], {
    cwd: home, encoding: 'utf8', env: { HOME: home, PATH: home, NODE_OPTIONS: '--no-global-search-paths' }, timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  fs.rmSync(path.dirname(packageDirectory), { recursive: true });
  fs.unlinkSync(archive);
  const payload = installed(home, host);
  const cli = path.join(payload, 'runtime/workrelay.cjs');
  assert.ok(fs.statSync(cli).isFile());
  return { cli, home, payload };
}

test('installed runtimes reconcile uncertain publication and merge after restoring a compatible installation', t => {
  const root = scratch();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const current = installRuntime(root, buildPackage(path.join(root, 'default-artifact')), 'current', 'codex', 'workrelay');
  const candidate = pack('qualification', mkdir(path.join(root, 'saved-artifact')));
  const saved = installRuntime(root, candidate, 'saved', 'claude-code', 'workrelay-runtime-probe');
  assert.notEqual(fs.statSync(current.cli).ino, fs.statSync(saved.cli).ino);
  const savedCopy = path.join(root, 'saved-skill');
  const currentCopy = path.join(root, 'current-skill');
  fs.renameSync(saved.payload, savedCopy);
  const f = remoteFixture(t, { active: current.cli, verifyFirst: true });
  const started = f.run('codex');
  assert.equal(started.status, 0, started.stderr);
  const finished = JSON.parse(started.stdout);
  assert.equal(finished.state, 'verified');
  assert.equal(finished.repairs, 1);
  const run = finished.run;
  const records = () => inventory(path.dirname(f.intake), true);
  const guard = privateReceipt(f, 'intake.json');
  assert.equal(guard.task, task);
  assert.match(guard.runId, /^[0-9a-f-]{36}$/);
  const actions = privateReceipt(f, 'journal.json').actions;
  assert.deepEqual(actions.map(row => row.kind), ['verify', 'repair', 'verify']);
  assert.equal(actions.at(-1).id, run);
  assert.equal(privateReceipt(f, 'repair@1.json').run, actions[0].id);
  const workerHistory = f.observe();
  assert.deepEqual(workerHistory.map(row => row.stage), ['verify', 'repair', 'verify']);
  assert.deepEqual(workerHistory[0].ids, workerHistory.at(-1).ids);
  const fallback = (command, options) => f.cli(command, run, options, saved);

  function restoreSaved(action) {
    fs.renameSync(current.payload, currentCopy);
    fs.renameSync(savedCopy, saved.payload);
    try {
      assert.equal(fs.existsSync(current.cli), false);
      action();
    } finally {
      fs.renameSync(saved.payload, savedCopy);
      fs.renameSync(currentCopy, current.payload);
    }
  }

  function unchanged(fn) {
    const before = records();
    fn();
    assert.deepEqual(records(), before, 'An unresolved attempt changed the records.');
  }

  function addsRecords(names, action) {
    const before = records();
    action();
    const after = records();
    assert.deepEqual(Object.keys(after).filter(name => !Object.hasOwn(before, name)).sort(), names.sort());
    assert.deepEqual(Object.fromEntries(Object.keys(before).map(name => [name, after[name]])), before);
  }

  function incompatible(command, options) {
    f.tamper('intake.json', intake => ({ ...intake, format: 'unsupported-format' }), () => {
      const before = f.calls();
      unchanged(() => rejected(fallback(command, options)));
      assert.deepEqual(f.calls(), before);
    });
  }

  f.configure({ hideCreate: true, lostCreate: true });
  assert.equal(f.finish(run, 'codex', f.publication).data.status, 'unconfirmed');
  const publish = privateReceipt(f, 'publish-attempt.json');
  assert.equal(publish.run, run);
  assert.equal(publish.target, target);
  assert.equal(publish.verifiedHead, f.head);
  assert.match(publish.payloadSha256, /^[a-f0-9]{64}$/);
  const pin = privateReceipt(f, 'handoff-pin.json');
  assert.equal(pin.schemaVersion, 2);
  assert.match(pin.attemptSha256, /^[a-f0-9]{64}$/);
  const beforeTamper = f.calls();
  f.tamper('publish-attempt.json', attempt => ({...attempt, payloadSha256: 'a'.repeat(64)}),
    () => rejected(f.finish(run, 'codex', f.publication)));
  assert.deepEqual(f.calls(), beforeTamper);
  restoreSaved(() => {
    incompatible('handoff', f.publication);
    unchanged(() => {
      assert.equal(fallback('handoff', f.publication).data.status, 'unconfirmed');
      assert.equal(fallback('handoff').data.status, 'unconfirmed');
    });
    f.configure({ hideCreate: false, prHead: 'f'.repeat(40) });
    unchanged(() => rejected(fallback('handoff')));
    f.configure({ prHead: f.head });
    addsRecords([task + '.handoff-pr.json', task + '.' + run + '.handoff.json'], () => {
      const observed = fallback('handoff');
      assert.equal(observed.status, 0, observed.stderr);
      assert.deepEqual(observed.data, { status: 'handed_off', target, base: 'main', branch, verifiedHead: f.head, prUrl });
    });
  });
  assert.deepEqual(f.mutations(), [create]);

  f.configure({ hideMerge: true, lostMerge: true });
  assert.equal(f.cli('merge', run, f.approval).data.status, 'unconfirmed');
  const attempted = privateReceipt(f, 'merge-attempt.json');
  assert.equal(attempted.prUrl, prUrl);
  assert.equal(attempted.run, run);
  assert.equal(attempted.verifiedHead, f.head);
  restoreSaved(() => {
    incompatible('merge', f.approval);
    unchanged(() => {
      rejected(fallback('merge', ['--approve-pr', prUrl, '--approve-head', 'f'.repeat(40)]));
      assert.equal(fallback('merge', f.approval).data.status, 'unconfirmed');
      assert.equal(fallback('merge').data.status, 'unconfirmed');
    });
    f.configure({ hideMerge: false, prHead: 'f'.repeat(40) });
    unchanged(() => rejected(fallback('merge')));
    f.configure({ prHead: f.head });
    addsRecords([task + '.' + run + '.merge.json'], () => {
      const result = fallback('merge');
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(result.data, { status: 'merged', prUrl, verifiedHead: f.head, mergeSha: f.mergeSha });
      assert.deepEqual(fallback('merge').data, result.data);
    });
  });
  assert.deepEqual(f.mutations(), [create, put]);
  assert.deepEqual(f.observe(), workerHistory);
});

function rejected(result) {
  assert.notEqual(result.status, 0, result.stdout);
  assert.ok(!['handed_off', 'merged'].includes(result.data?.status));
}

function privateReceipt(f, suffix) {
  const file = f.record(suffix);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' guarded supervisor result reaches PR and approved merge without duplicate sends', t => {
    const f = remoteFixture(t);
    const execution = f.run(provider);
    assert.equal(execution.status, 0, execution.stderr + execution.stdout);
    const finished = JSON.parse(execution.stdout);
    assert.equal(finished.state, 'verified');
    assert.equal(finished.provider, provider);
    const run = finished.run;
    assert.match(run, /^[0-9a-f-]{36}$/);
    assert.equal(privateReceipt(f, 'intake.json').format, 'workrelay-task-journal');
    assert.deepEqual(f.observe().map(entry => entry.stage), ['work', 'verify']);
    assert.deepEqual(f.calls(), []);
    const verify = privateReceipt(f, run + '.verification.json');
    assert.equal(verify.revision, f.head);
    assert.ok(verify.checks.every(check => check.status === 'pass'));

    const body = f.record(run + '.verification.json');
    fs.renameSync(body, body + '.held');
    try {
      assert.ok(fs.existsSync(f.record(run + '.observation.json')));
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
      assert.deepEqual(f.calls(), []);
    } finally {
      fs.renameSync(body + '.held', body);
    }

    rejected(f.finish(run, provider === 'codex' ? 'claude' : 'codex', f.publication));
    f.tamper('supervisor-status.json', status => ({ ...status, run: 'stale-run' }), () => {
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
    });
    f.tamper('supervisor-status.json', status => ({ ...status, state: 'running', reason: null }), () => {
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
    });
    f.tamper('journal.json', journal => ({
      ...journal,
      actions: journal.actions.map(action => action.id === run ? {
        ...action,
        attempt: { ...action.attempt, result: { ...action.attempt.result, evidenceSha256: 'e'.repeat(64) } },
      } : action),
    }), () => {
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
    });
    f.tamper('execution-seal.json', seal => ({ ...seal, executionSha256: 'b'.repeat(64) }), () => {
      rejected(f.finish(run, provider, f.publication));
    });
    f.tamper('journal.json', journal => ({
      ...journal,
      actions: journal.actions.map(action => action.id === run ? { ...action, slot: 'check-99' } : action),
    }), () => {
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
    });
    f.tamper(run + '.observation.json', seal => ({ ...seal, digest: 'c'.repeat(64) }), () => {
      rejected(f.finish(run, provider, f.publication));
      rejected(f.cli('handoff', run, f.publication));
    });
    assert.deepEqual(f.calls(), []);
    assert.equal(fs.existsSync(f.record('publish-attempt.json')), false);
    assert.equal(fs.existsSync(f.record('merge-attempt.json')), false);

    const missing = f.finish(run, provider);
    assert.equal(missing.status, 1, missing.stderr);
    assert.equal(missing.data.status, 'no_pr');
    f.configure({ canPush: false });
    rejected(f.finish(run, provider, f.publication));
    assert.deepEqual(f.mutations(), []);

    f.configure({ canPush: true, hideCreate: true, lostCreate: true });
    assert.equal(f.finish(run, provider, f.publication).data.status, 'unconfirmed');
    assert.equal(f.finish(run, provider, f.publication).data.status, 'unconfirmed');
    assert.deepEqual(f.mutations(), [create]);
    assert.equal(fs.existsSync(f.record(run + '.handoff.json')), false);
    const initialAttempt = fs.readFileSync(f.record('publish-attempt.json'));

    f.configure({ hideCreate: false });
    const handed = f.cli('handoff', run);
    assert.equal(handed.status, 0, handed.stderr);
    assert.deepEqual(handed.data, { status: 'handed_off', target, base: 'main', branch, verifiedHead: f.head, prUrl });
    assert.deepEqual(f.finish(run, provider).data, handed.data);
    assert.equal(privateReceipt(f, run + '.handoff.json').run, run);
    assert.deepEqual(fs.readFileSync(f.record('publish-attempt.json')), initialAttempt);
    assert.deepEqual(f.mutations(), [create]);

    const approvalNeeded = f.cli('merge', run);
    assert.equal(approvalNeeded.data.status, 'approval_required');
    rejected(f.cli('merge', run, ['--approve-pr', prUrl, '--approve-head', 'f'.repeat(40)]));
    f.tamper(run + '.observation.json', seal => ({ ...seal, head: 'f'.repeat(40) }), () => {
      const previous = f.calls().length;
      rejected(f.cli('merge', run, f.approval));
      assert.equal(f.calls().length, previous);
    });
    assert.deepEqual(f.mutations(), [create]);

    f.configure({ hideMerge: true, lostMerge: true });
    assert.equal(f.cli('merge', run, f.approval).data.status, 'unconfirmed');
    assert.equal(f.cli('merge', run, f.approval).data.status, 'unconfirmed');
    assert.equal(fs.existsSync(f.record(run + '.merge.json')), false);
    assert.deepEqual(f.mutations(), [create, put]);
    f.configure({ hideMerge: false });
    const merged = f.cli('merge', run);
    assert.equal(merged.status, 0, merged.stderr);
    assert.deepEqual(merged.data, { status: 'merged', prUrl, verifiedHead: f.head, mergeSha: f.mergeSha });
    assert.equal(privateReceipt(f, run + '.merge.json').mergeSha, f.mergeSha);
    assert.deepEqual(f.mutations(), [create, put]);
  });

  for (const handedOff of [false, true]) {
    test(provider + ' a saved revocation blocks ' + (handedOff ? 'merge' : 'publication') +
        ' before the status report is updated', t => {
      const f = remoteFixture(t);
      const execution = f.run(provider);
      assert.equal(execution.status, 0, execution.stderr);
      const { run } = JSON.parse(execution.stdout);
      if (handedOff) {
        f.configure({ mode: 'open' });
        assert.equal(f.cli('handoff', run).data.status, 'handed_off');
      }
      const before = f.calls();
      const file = f.record('supervisor-status.json');
      const verified = fs.readFileSync(file);
      const denied = f.run(provider, 'denied', 'off', 'resume');
      assert.equal(denied.status, 1, denied.stderr);
      assert.equal(JSON.parse(denied.stdout).reason, 'permission_denied');
      const { runId } = privateReceipt(f, 'intake.json');
      assert.deepEqual(privateReceipt(f, 'revoked-' + runId + '.json'), { runId });
      // Model a crash between committing the revocation and publishing the new notice.
      fs.writeFileSync(file, verified);
      if (handedOff) {
        rejected(f.cli('merge', run, f.approval));
      } else {
        rejected(f.finish(run, provider, f.publication));
        rejected(f.cli('handoff', run, f.publication));
      }
      assert.deepEqual(f.calls(), before);
      assert.deepEqual(f.mutations(), []);
    });
  }

  for (const drift of ['rotated', 'removed']) {
    test(provider + ' revocation survives a ' + drift + ' validator', t => {
      const f = remoteFixture(t);
      const execution = f.run(provider);
      assert.equal(execution.status, 0, execution.stderr);
      const { run } = JSON.parse(execution.stdout);
      const validator = path.join(path.dirname(f.workspace), 'approved validator');
      if (drift === 'removed') fs.unlinkSync(validator);
      else fs.appendFileSync(validator, '\n// rotated\n');
      const denied = f.run(provider, 'denied', 'off', 'resume');
      assert.equal(denied.status, 1, denied.stderr);
      assert.equal(JSON.parse(denied.stdout).reason, 'permission_denied');
      const { runId } = privateReceipt(f, 'intake.json');
      assert.deepEqual(privateReceipt(f, 'revoked-' + runId + '.json'), { runId });
      rejected(f.finish(run, provider, f.publication));
      assert.deepEqual(f.calls(), []);
    });
  }

  test(provider + ' denied supervisory task cannot publish or merge', t => {
    const f = remoteFixture(t);
    const denied = f.run(provider, 'denied');
    assert.equal(denied.status, 1, denied.stderr + denied.stdout);
    assert.equal(JSON.parse(denied.stdout).state, 'needs_input');
    assert.deepEqual(f.observe(), []);
    rejected(f.finish('absent-run', provider, f.publication));
    rejected(f.cli('handoff', 'absent-run', f.publication));
    rejected(f.cli('merge', 'absent-run', f.approval));
    assert.deepEqual(f.calls(), []);
    assert.equal(fs.existsSync(f.record('publish-attempt.json')), false);
    assert.equal(fs.existsSync(f.record('merge-attempt.json')), false);
  });
}

function canIsolate(t) {
  if (process.platform === 'darwin') {
    if (spawnSync('/usr/bin/sandbox-exec',
      ['-p', '(version 1)(allow default)', '/bin/sh', '-c', ':'], { timeout: 5000 }).status === 0) return true;
    if (process.env.WORKRELAY_REQUIRE_ISOLATION === '1') assert.fail('macOS validator isolation was unavailable.');
  }
  t.skip('macOS sandbox unavailable to this process');
  return false;
}

function liveFixture(t, provider, scenario, active) {
  const f = remoteFixture(t, { active });
  const root = path.dirname(f.workspace);
  const executable = path.join(root, 'bin', provider);
  fs.writeFileSync(executable, '#!/bin/sh\nexec ' + [process.execPath, path.join(__dirname, 'finish-live.cjs'),
    path.join(root, 'trace.ndjson'), provider, scenario].map(quote).join(' ') + ' "$@"\n');
  const checks = JSON.stringify(['profile-1', 'report', 'scope'].map(id =>
    ({ id, status: 'pass', evidence: 'Provisional independent observation.' })));
  fs.writeFileSync(path.join(root, 'approved validator'), [
    '#!/bin/sh', '# workrelay: isolated-v1', 'set -eu', '[ "${WORKRELAY_ISOLATED:-}" = 1 ]',
    'IFS= read -r report < report.md', '[ "$report" = "The report includes observations." ]',
    'printf "%s\\n" ' + quote(checks), '',
  ].join('\n'));
  return f;
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' installed runtime cannot replay an unconfirmed live prompt', t => {
    if (!canIsolate(t)) return;
    const root = scratch();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const host = provider === 'claude' ? 'claude-code' : 'codex';
    const { cli } = installRuntime(root, buildPackage(path.join(root, 'out')), 'home', host, 'workrelay');
    for (const scenario of ['wrong-path', 'disconnect', 'signal']) {
      const f = liveFixture(t, provider, scenario, cli);
      const expected = provider === 'codex' && scenario === 'wrong-path' ? ['start'] : ['start', 'prompt'];
      for (const operation of ['run', 'resume']) {
        const result = f.run(provider, 'allowed', 'on', operation);
        assert.equal(result.status, 1, result.stdout + result.stderr);
        const status = JSON.parse(result.stdout);
        assert.equal(status.state, 'needs_input');
        assert.equal(status.run, null);
        assert.equal(status.restarts, 0);
        if (scenario === 'signal') assert.equal(status.reason, 'unknown_delivery');
        assert.deepEqual(f.observe().map(row => row.stage), expected);
        assert.deepEqual(privateReceipt(f, 'journal.json').actions.map(row => row.kind), ['start']);
        assert.deepEqual(f.verifications(), []);
        assert.deepEqual(f.calls(), []);
      }
    }
  });

  test(provider + ' actual isolated provisional pass cannot reach handoff, finish or merge', t => {
    if (!canIsolate(t)) return;
    const f = liveFixture(t, provider, 'provisional', runtime);
    const outcome = f.run(provider, 'allowed', 'on');
    assert.equal(outcome.status, 1, outcome.stderr + outcome.stdout);
    const observed = JSON.parse(outcome.stdout);
    assert.equal(observed.state, 'needs_input', outcome.stderr);
    assert.equal(observed.reason, 'needs_input');
    assert.equal(observed.run, null);
    assert.equal(observed.liveVerification, true);
    assert.deepEqual(f.observe(), [{ stage: 'provisional' }]);
    const journal = privateReceipt(f, 'journal.json');
    const early = journal.actions.find(row => row.slot.startsWith('early-'));
    assert.equal(early.kind, 'verify');
    assert.equal(early.attempt.result.status, 'success');
    assert.equal(fs.existsSync(f.record(early.id + '.verification.json')), false);
    rejected(f.finish(early.id, provider, f.publication));
    rejected(f.cli('handoff', early.id, f.publication));
    rejected(f.cli('merge', early.id, f.approval));
    assert.deepEqual(f.calls(), []);
    assert.equal(fs.existsSync(f.record('publish-attempt.json')), false);
    assert.equal(fs.existsSync(f.record('merge-attempt.json')), false);
    const revoked = f.run(provider, 'denied', 'on', 'resume');
    assert.equal(revoked.status, 1, revoked.stderr);
    assert.equal(JSON.parse(revoked.stdout).reason, 'permission_denied');
    assert.deepEqual(f.observe(), [{ stage: 'provisional' }]);
  });
}
