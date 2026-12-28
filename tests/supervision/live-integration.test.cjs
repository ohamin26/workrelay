'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const buildRecoveryRuntime = require('./recovery-runtime.cjs');
const runtime = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const driver = path.join(__dirname, 'live-integration-provider.cjs');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const task = 'isolated-report';
const source = 'Verify an isolated report.\n';
const approved = 'approved report\n';
const ids = ['profile-1', 'report', 'scope'];

function macSandboxAvailable() {
  if (process.platform !== 'darwin') return false;
  const result = spawnSync('/usr/bin/sandbox-exec',
    ['-p', '(version 1)(allow default)', '/bin/sh', '-c', ':'], { timeout: 5000 });
  return result.status === 0 && result.signal === null;
}

function validatorSource(secret, work, head, planDigest, mode) {
  const checks = failing => JSON.stringify(ids.map(id => ({
    id, status: failing && id === 'report' ? 'fail' : 'pass', evidence: 'Checked independently.',
  })));
  const failure = JSON.stringify({
    checks: JSON.parse(checks(true)), regression: { criterion: 'report', baseline: 'fail', candidate: 'fail', control: 'pass' },
  });
  return [
    '#!/bin/sh',
    '# workrelay: isolated-v1',
    'set -eu',
    'IFS= read -r plan',
    'IFS= read -r report < report.md',
    ...ids.map(id => 'case "$plan" in *' + quote('"id":"' + id + '"') + '*) ;; *) exit 71 ;; esac'),
    'case "$plan" in *' + quote('"planSha256":"' + planDigest + '"') + '*) ;; *) exit 72 ;; esac',
    'if [ "${WORKRELAY_ISOLATED:-}" = 1 ]; then',
    '  [ -z "${WORKRELAY_FIXTURE_TRACE:-}" ]',
    '  [ "$HOME" = "$TMPDIR" ]',
    '  [ "$(pwd -P)" != ' + quote(work) + ' ]',
    '  if ( : < ' + quote(secret) + ' ) 2>/dev/null || ( : > report.md ) 2>/dev/null; then exit 73; fi',
    ...(mode === 'repair' ? [
      '  [ "$report" = stale ]',
      '  case "$plan" in *' + quote('"revision":"' + head + '"') + '*) exit 74 ;; esac',
      '  printf "%s\\n" ' + quote(failure),
    ] : [
      '  [ "$report" = ' + quote(approved.trimEnd()) + ' ]',
      '  case "$plan" in *' + quote('"revision":"' + head + '"') + '*) ;; *) exit 75 ;; esac',
      '  printf "%s\\n" ' + quote(checks(false)),
    ]),
    'else',
    '  [ "$(pwd -P)" = ' + quote(work) + ' ]',
    '  [ "$report" = ' + quote(approved.trimEnd()) + ' ]',
    '  case "$plan" in *' + quote('"revision":"' + head + '"') + '*) ;; *) exit 76 ;; esac',
    '  IFS= read -r agent_pid < "$WORKRELAY_FIXTURE_PROVIDER_PID"',
    '  if kill -0 "$agent_pid" 2>/dev/null; then exit 77; fi',
    '  printf "%s\\n" "final verification" >> "$WORKRELAY_FIXTURE_TRACE"',
    ...(mode === 'final-failure' ? ['  exit 78'] : ['  printf "%s\\n" ' + quote(checks(false))]),
    'fi',
    '',
  ].join('\n');
}

function fixture(t, provider, mode) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-live-integration-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const work = path.join(root, 'checkout');
  const records = path.join(root, 'records');
  const bin = path.join(root, 'bin');
  const trace = path.join(root, 'trace');
  const pid = path.join(root, 'provider-pid');
  const validator = path.join(root, 'validator');
  for (const dir of [work, records, bin]) fs.mkdirSync(dir, { mode: 0o700 });
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, HOME: root,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
    WORKRELAY_FIXTURE_MODE: mode, WORKRELAY_FIXTURE_TRACE: trace,
    WORKRELAY_FIXTURE_WORK: work, WORKRELAY_FIXTURE_PROVIDER_PID: pid,
  };
  fs.writeFileSync(path.join(bin, provider), '#!/bin/sh\nexec ' +
    [process.execPath, driver, provider].map(quote).join(' ') + ' "$@"\n', { mode: 0o700 });

  function spawn(binary, args) {
    const result = spawnSync(binary, args, { cwd: work, env, encoding: 'utf8', timeout: 35000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }
  function diagnostics(result) {
    const error = trace + '.error';
    return result.stdout + result.stderr + (fs.existsSync(error) ? fs.readFileSync(error, 'utf8') : '');
  }
  function git(...args) {
    const result = spawn('git', ['-c', 'core.hooksPath=/dev/null',
      '-c', 'user.name=WorkRelay Fixture', '-c', 'user.email=fixture@example.test', ...args]);
    assert.equal(result.status, 0, diagnostics(result));
    return result.stdout.trimEnd();
  }
  function cli(...args) { return spawn(process.execPath, [runtime, ...args]); }
  function success(...args) {
    const result = cli(...args);
    assert.equal(result.status, 0, diagnostics(result));
    return JSON.parse(result.stdout);
  }
  function write(name, value) {
    const file = path.join(root, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode: 0o600 });
    return file;
  }

  git('init', '-q', '--initial-branch=main');
  fs.writeFileSync(path.join(work, 'report.md'), approved);
  git('add', '--', 'report.md');
  git('commit', '-qm', 'Approved baseline');
  const head = git('rev-parse', 'HEAD');
  const secret = write('outside-snapshot', 'protected\n');
  const request = write('request', source);
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'isolated', version: '1.0', sources: ['file'],
    workspace: { mode: 'directory', path: work }, recordsDir: records,
    roles: { implementer: 'stand-in provider', verifier: 'independent shell' },
    verification: [{ method: 'Read the report', outcome: 'Report exists' }],
  });
  const criteria = write('criteria.json', [
    { id: 'report', kind: 'behavior', required: true, method: 'Read the report', outcome: 'Approved data remains' },
    { id: 'scope', kind: 'scope', required: true, method: 'Check source boundaries', outcome: 'Original commits remain' },
  ]);
  const { intake, plan } = success('manage', 'prepare', '--profile', profile, '--task', task,
    '--file', request, '--criteria', criteria, '--record');
  const notes = write('notes.json', {
    task, decisions: ['Keep the approved baseline'], remaining: [], additionalRequirements: [], failures: [],
    lastCheck: 'No check yet', lastRun: null, nextAction: 'Review the report',
  });
  success('manage', 'save', '--intake', intake, '--request', request, '--notes', notes);
  fs.writeFileSync(validator, validatorSource(secret, work, head, plan.planSha256, mode), { mode: 0o700 });

  const options = ['--intake', intake, '--request', request, '--provider', provider,
    '--validator', validator, '--access', 'allowed', '--timeout', '20', '--live-verification=on'];
  const run = (operation = 'run') => cli('supervise', operation, ...options);
  async function crashAt(boundary) {
    const bundle = await buildRecoveryRuntime(root);
    const result = spawnSync(process.execPath, [bundle, 'supervise', 'run', ...options], {
      cwd: work, env: { ...env, WORKRELAY_RECOVERY_FAULT: boundary }, encoding: 'utf8', timeout: 35000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, 'SIGKILL', diagnostics(result));
  }
  const recordFiles = suffix => fs.readdirSync(records).filter(file => file.endsWith(suffix));
  const record = file => {
    const full = path.join(records, file);
    assert.equal(fs.statSync(full).mode & 0o777, 0o600);
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  };
  return { run, crashAt, diagnostics, git, head, plan, recordFiles, record,
    events: () => fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trimEnd().split('\n') : [],
    secret: () => fs.readFileSync(secret, 'utf8'),
  };
}

const supported = macSandboxAvailable();

test('forced live verification refuses to launch if the macOS sandbox is unavailable', t => {
  if (supported) return t.skip('OS sandbox is active');
  if (process.platform === 'darwin' && process.env.WORKRELAY_REQUIRE_ISOLATION === '1') {
    assert.fail('macOS validator isolation could not be verified.');
  }
  const suite = fixture(t, 'codex', 'repair');
  const result = suite.run();
  assert.equal(result.status, 64, suite.diagnostics(result));
  assert.equal(result.stdout, '');
  assert.deepEqual(suite.events(), []);
  assert.deepEqual(suite.recordFiles('.verification.json'), []);
});

for (const provider of ['codex', 'claude']) {
  for (const boundary of ['received', 'turn-saved', 'turn-confirmed']) {
    test(provider + ' never repeats a live session interrupted at ' + boundary, async t => {
      if (!supported) return t.skip('OS sandbox unavailable to this process');
      const suite = fixture(t, provider, 'pass');
      await suite.crashAt(boundary);
      const provisional = ['agent start', 'provisional pass'];
      assert.deepEqual(suite.events(), provisional);
      assert.deepEqual(suite.recordFiles('.verification.json'), []);
      const result = suite.run('resume');
      const saved = boundary !== 'received';
      assert.equal(result.status, saved ? 0 : 1, suite.diagnostics(result));
      const state = JSON.parse(result.stdout);
      assert.equal(state.liveVerification, true);
      assert.equal(state.state, saved ? 'verified' : 'needs_input');
      assert.equal(state.reason, saved ? 'verified' : 'unknown_delivery');
      assert.deepEqual(suite.events(), saved ? [...provisional, 'final verification'] : provisional);
      assert.equal(suite.recordFiles('.verification.json').length, Number(saved));
    });
  }

  test(provider + ' repairs in the same isolated turn and requires a fresh check after the provider exits', t => {
    if (!supported) return t.skip('OS sandbox unavailable to this process');
    const suite = fixture(t, provider, 'repair');
    const result = suite.run();
    assert.equal(result.status, 0, suite.diagnostics(result));
    const state = JSON.parse(result.stdout);
    assert.equal(state.state, 'verified');
    assert.equal(state.liveVerification, true);
    assert.equal(state.provider, provider);
    assert.equal(state.restarts, 0);
    assert.equal(state.repairs, 1);
    assert.equal(state.reverifiedCommit, suite.head);
    assert.deepEqual(suite.events(), ['agent start', 'in-turn repair', 'final verification']);
    assert.equal(suite.git('rev-parse', 'HEAD'), suite.head);
    assert.equal(suite.git('status', '--porcelain'), '');
    assert.equal(suite.secret(), 'protected\n');
    const runs = suite.recordFiles('.verification.json').map(suite.record);
    assert.equal(runs.length, 2);
    const failed = runs.find(run => run.state === 'blocked');
    const final = runs.find(run => run.state === 'completed');
    assert.ok(failed && final);
    assert.equal(failed.planSha256, suite.plan.planSha256);
    assert.equal(final.planSha256, suite.plan.planSha256);
    assert.match(failed.revision, /^[a-f0-9]{64}$/);
    assert.equal(final.run, state.run);
    assert.equal(final.revision, suite.head);
    assert.deepEqual(failed.checks.filter(check => check.status === 'fail').map(check => check.id), ['report']);
    assert.deepEqual(final.checks.map(check => [check.id, check.status]), ids.map(id => [id, 'pass']));
    assert.equal(suite.recordFiles('.repair@1.json').length, 1);
    assert.equal(suite.recordFiles('.repair@2.json').length, 0);
  });
}

for (const [provider, mode, reason, events] of [
  ['codex', 'help', 'needs_input', ['agent start', 'provisional pass']],
  ['claude', 'final-failure', 'validation_failed', ['agent start', 'provisional pass', 'final verification']],
]) {
  test(provider + ' does not count a provisional pass as final evidence when ' + mode + ' follows', t => {
    if (!supported) return t.skip('OS sandbox unavailable to this process');
    const suite = fixture(t, provider, mode);
    const result = suite.run();
    assert.equal(result.status, 1, suite.diagnostics(result));
    const state = JSON.parse(result.stdout);
    assert.equal(state.liveVerification, true);
    assert.equal(state.state, 'needs_input', suite.diagnostics(result));
    assert.equal(state.reason, reason, suite.diagnostics(result));
    assert.equal(state.repairs, 0);
    assert.equal(state.run, null);
    assert.deepEqual(suite.events(), events);
    assert.deepEqual(suite.recordFiles('.verification.json'), []);
  });
}
