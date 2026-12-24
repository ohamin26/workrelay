'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const scripts = path.resolve(__dirname, '../../skills/workrelay/scripts');
const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-intake-parity-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const records = path.join(root, 'records');
  fs.mkdirSync(records, { mode: 0o700 });
  const profile = path.join(root, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({
    schemaVersion: 1, id: 'parity-profile', version: '1.0', sources: ['file', 'chat'],
    workspace: { path: '.', mode: 'directory' }, recordsDir: 'records',
    roles: { verifier: '검증', implementer: '구현' },
    verification: [{ outcome: '변경 사항 확인', method: '검사' }],
    defaults: { base: 'main', target: 'fixture/suggested' }, implementationMethod: 'native',
  }));
  const task = 'compare';
  const args = ['--profile', profile, '--task', task, '--chat'];
  const receipt = path.join(records, task + '.intake.json');
  function command(runtime, name, opts) {
    return runtime === 'node'
      ? [process.execPath, [candidate, name, ...opts]]
      : ['ruby', [path.join(scripts, name + '.rb'), ...opts]];
  }
  function run(runtime, name, opts, input = '') {
    const [exe, argv] = command(runtime, name, opts);
    const result = spawnSync(exe, argv, { cwd: root, input, encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }
  function record(runtime, input) {
    const [exe, argv] = command(runtime, 'intake', [...args, '--record']);
    return new Promise((resolve, reject) => {
      const child = spawn(exe, argv, { cwd: root, timeout: 10000 });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
      child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
      child.on('error', reject);
      child.on('close', status => resolve({ status, stdout, stderr }));
      child.stdin.on('error', reject);
      child.stdin.end(input);
    });
  }
  return { args, profile, receipt, records, run, record, task };
}

test('intake produces identical Ruby and Node receipt bytes and preserves the request bytes', t => {
  const f = fixture(t);
  const input = '입력 원문\r\n두 번째 줄\n';
  const legacy = f.run('ruby', 'intake', f.args, input);
  const migrated = f.run('node', 'intake', f.args, input);
  assert.deepEqual(migrated, legacy);
  assert.equal(migrated.status, 0);
  assert.equal(migrated.stderr, '');
  assert.doesNotMatch(migrated.stdout, /입력 원문/);
  assert.deepEqual(fs.readdirSync(f.records), []);
  assert.deepEqual(JSON.parse(migrated.stdout).source, { type: 'chat', sha256: digest(input) });
});

test('concurrent Ruby and Node intake writers cannot replace the same receipt', async t => {
  const f = fixture(t);
  const results = await Promise.all([f.record('ruby', 'first\n'), f.record('node', 'second\r\n')]);
  const [winner, loser] = results.sort((a, b) => a.status - b.status);
  assert.equal(winner.status, 0, winner.stderr);
  assert.equal(winner.stderr, '');
  assert.deepEqual(loser, {
    status: 73,
    stdout: '',
    stderr: 'Error: This task already has an intake record. Inspect it and preview changes without --record.\n',
  });
  assert.equal(fs.readFileSync(f.receipt, 'utf8'), winner.stdout);
  assert.equal(fs.statSync(f.receipt).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(f.records), [path.basename(f.receipt)]);
});

test('both runtimes refuse a rewritten destination confirmation', t => {
  const f = fixture(t);
  const intake = ['--intake', f.receipt];
  const chosen = ['--target', 'fixture/review', '--base', 'release/draft'];
  assert.equal(f.run('node', 'intake', [...f.args, '--record'], 'work item').status, 0);
  const original = fs.readFileSync(f.receipt);
  assert.equal(f.run('ruby', 'destination', ['confirm', ...intake, ...chosen]).status, 0);
  const show = ['show', ...intake];
  assert.deepEqual(f.run('node', 'destination', show), f.run('ruby', 'destination', show));
  const confirmationName = fs.readdirSync(f.records).find(name => name.startsWith(f.task + '.destination@'));
  assert.ok(confirmationName);
  fs.appendFileSync(path.join(f.records, confirmationName), '\n');
  for (const runtime of ['node', 'ruby']) {
    const rejected = f.run(runtime, 'destination', show);
    assert.deepEqual(rejected, {
      status: 64,
      stdout: '',
      stderr: 'Error: Destination confirmation does not match the original intake.\n',
    });
  }
  assert.deepEqual(fs.readFileSync(f.receipt), original);
});
