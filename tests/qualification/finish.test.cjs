'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture: supervise } = require('../supervision/integration-fixture.cjs');

const runtime = process.env.WORKRELAY_QUALIFICATION_RUNTIME ||
  path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const target = 'example/report';
const branch = 'work/report';
const prUrl = `https://github.com/${target}/pull/42`;
const create = `POST repos/${target}/pulls`;
const put = `PUT repos/${target}/pulls/42/merge`;
const task = 'supervisor-integration';
const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";

function remoteFixture(t) {
  const f = supervise(t, 'pass', runtime);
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
  const cli = (command, run, extra = []) => {
    const result = spawnSync(process.execPath, [runtime, command, '--intake', intake, '--run', run,
      '--checkout', f.workspace, '--branch', branch, ...extra], {
      env: { PATH: bin + path.delimiter + process.env.PATH, HOME: root, LC_ALL: 'C',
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
  const run = (provider, access = 'allowed', mode = 'off') => f.cli(...f.argv('run', provider, ['--live-verification=' + mode], 20, access));
  return { ...f, run, record, state, configure, calls, mutations, approval, publication, cli, finish, tamper,
    head, mergeSha, intake };
}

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

for (const provider of ['codex', 'claude']) {
  test(provider + ' actual isolated provisional pass cannot reach handoff, finish or merge', t => {
    const available = process.platform === 'darwin' && spawnSync('/usr/bin/sandbox-exec',
      ['-p', '(version 1)(allow default)', '/bin/sh', '-c', ':'], { timeout: 5000 }).status === 0;
    if (!available) {
      if (process.platform === 'darwin' && process.env.WORKRELAY_REQUIRE_ISOLATION === '1') {
        assert.fail('macOS validator isolation was unavailable.');
      }
      t.skip('macOS sandbox unavailable to this process');
      return;
    }
    const f = remoteFixture(t);
    const root = path.dirname(f.workspace);
    const executable = path.join(root, 'bin', provider);
    fs.writeFileSync(executable, '#!/bin/sh\nexec ' + [process.execPath, path.join(__dirname, 'finish-live.cjs'),
      path.join(root, 'trace.ndjson'), provider].map(quote).join(' ') + ' "$@"\n');
    const checks = JSON.stringify(['profile-1', 'report', 'scope'].map(id =>
      ({ id, status: 'pass', evidence: 'Provisional independent observation.' })));
    fs.writeFileSync(path.join(root, 'approved validator'), [
      '#!/bin/sh', '# workrelay: isolated-v1', 'set -eu', '[ "${WORKRELAY_ISOLATED:-}" = 1 ]',
      'IFS= read -r report < report.md', '[ "$report" = "The report includes observations." ]',
      'printf "%s\\n" ' + quote(checks), '',
    ].join('\n'));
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
  });
}
