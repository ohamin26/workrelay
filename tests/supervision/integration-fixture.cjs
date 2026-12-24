'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { original, goodReport, evidence, ids } = require('./integration-double.cjs');

const builtCandidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const double = path.join(__dirname, 'integration-double.cjs');
const task = 'supervisor-integration';
const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
const diagnostic = 'Cannot start or inspect supervision. Check options, task lock, private files and validator.\n';

function fixture(t, scenario, candidate = builtCandidate) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-supervision-integration-')));
  const workspace = path.join(root, 'checkout');
  const records = path.join(root, 'records');
  const bin = path.join(root, 'bin');
  const trace = path.join(root, 'trace.ndjson');
  const request = path.join(root, 'request.txt');
  const validator = path.join(root, 'approved validator');
  const children = [];
  t.after(async () => {
    try {
      await Promise.all(children.map(({ child, done }) => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        return done;
      }));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  for (const name of [workspace, records, bin]) fs.mkdirSync(name, { mode: 0o700 });
  function write(file, value, mode = 0o600) {
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode });
    return file;
  }
  function executable(file, name) {
    const args = [process.execPath, double, name, scenario, workspace, trace].map(quote);
    write(file, '#!/bin/sh\nexec ' + args.join(' ') + ' "$@"\n', 0o700);
  }
  for (const provider of ['codex', 'claude']) executable(path.join(bin, provider), provider);
  executable(validator, 'validator');

  // Resolve both providers locally and limit Git to the fixture repository.
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, HOME: root, TZ: 'UTC', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  };
  for (const forbidden of ['gh', 'ssh', 'curl']) {
    write(path.join(bin, forbidden), '#!/bin/sh\nprintf "%s\\n" unexpected >> ' + quote(trace) + '\nexit 97\n', 0o700);
  }
  function checked(binary, args, cwd = root) {
    const result = spawnSync(binary, args, { env, cwd, encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  }
  const git = (...args) => checked('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args], workspace);
  git('init', '-q');
  const report = write(path.join(workspace, 'report.md'), goodReport);
  git('add', 'report.md');
  git('commit', '-qm', 'Fixture report');
  const head = git('rev-parse', 'HEAD').trim();
  write(request, original);
  const profile = write(path.join(root, 'profile.json'), {
    schemaVersion: 1, id: task, version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'provider double', verifier: 'independent process' },
    verification: [{ method: 'Open the report', outcome: 'Report is available' }],
  });
  const criteria = write(path.join(root, 'criteria.json'), [
    { id: 'report', kind: 'behavior', required: true, method: 'Confirm report text', outcome: 'Report includes observations' },
    { id: 'scope', kind: 'scope', required: true, method: 'Check approved scope', outcome: 'Only report changed' },
  ]);
  const notes = write(path.join(root, 'notes.json'), {
    task, decisions: ['Keep partial work'], failures: [], remaining: [], additionalRequirements: [],
    lastCheck: 'No checks yet.', lastRun: null, nextAction: 'Review the report.',
  });
  const prepared = JSON.parse(checked(process.execPath, [candidate, 'manage', 'prepare',
    '--profile', profile, '--task', task, '--file', request, '--criteria', criteria, '--record',
    '--target', 'example/report', '--base', 'main']));
  assert.equal(prepared.status, 'prepared');
  const intake = prepared.intake;
  checked(process.execPath, [candidate, 'manage', 'save', '--intake', intake, '--request', request, '--notes', notes]);
  if (scenario === 'verify-first') fs.writeFileSync(report, 'Draft fixture report.\n');

  function observe() {
    if (!fs.existsSync(trace)) return [];
    return fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(row => JSON.parse(row));
  }
  function cli(...args) {
    const result = spawnSync(process.execPath, [candidate, 'supervise', ...args], {
      env, cwd: root, encoding: 'utf8', timeout: 20000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(result.stdout + result.stderr, /Private supervision fixture/);
    return result;
  }
  const argv = (operation, provider, extra = [], timeout = 5, access = 'allowed') => [
    operation, '--intake', intake, '--request', request, '--provider', provider, '--validator', validator,
    '--access', access, '--timeout', String(timeout), ...extra,
  ];
  function fork(args) {
    const child = spawn(process.execPath, [candidate, 'supervise', ...args], { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const done = once(child, 'close').then(([code, signal]) => ({ code, signal, stdout, stderr }));
    children.push({ child, done });
    return { child, done };
  }
  function status() {
    const result = cli('status', '--intake', intake);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  }
  async function launched() {
    for (let n = 0; n < 200; n++) {
      const started = observe().find(row => row.pid);
      if (started) return started;
      await delay(25);
    }
    assert.fail('No provider double consumed the prompt.');
  }
  function record(name) {
    return JSON.parse(fs.readFileSync(path.join(records, task + '.' + name), 'utf8'));
  }
  function verifications() {
    return fs.readdirSync(records).filter(name => name.endsWith('.verification.json')).map(name =>
      JSON.parse(fs.readFileSync(path.join(records, name), 'utf8')));
  }
  return { argv, cli, fork, status, observe, launched, verifications, record, git, head, workspace, intake, candidate };
}

module.exports = { fixture, goodReport, ids, evidence, diagnostic };
