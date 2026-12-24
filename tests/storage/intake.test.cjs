'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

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
  function run(name, opts, input = '') {
    const argv = [candidate, name, ...opts];
    const result = spawnSync(process.execPath, argv, { cwd: root, input, encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }
  function record(input) {
    const argv = [candidate, 'intake', ...args, '--record'];
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, argv, { cwd: root, timeout: 10000 });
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
  return { args, root, receipt, records, run, record, task };
}

test('intake matches the receipt byte format and hashes the original request bytes', t => {
  const f = fixture(t);
  const input = '입력 원문\r\n두 번째 줄\n';
  const result = f.run('intake', f.args, input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /입력 원문/);
  assert.deepEqual(fs.readdirSync(f.records), []);
  const expected = {
    receiptSchemaVersion: 1,
    skillVersion: fs.readFileSync(path.join(__dirname, '../../skills/workrelay/VERSION'), 'utf8').trim(),
    profile: { id: 'parity-profile', version: '1.0' },
    task: f.task,
    source: { type: 'chat', sha256: digest(input) },
    workspace: { path: f.root, mode: 'directory' },
    recordsDir: f.records,
    roles: { verifier: '검증', implementer: '구현' },
    verification: [{ outcome: '변경 사항 확인', method: '검사' }],
    destination: null,
    suggestedDestination: { target: 'fixture/suggested', base: 'main' },
    publicationAuthority: 'not_granted',
    implementationMethod: 'native',
  };
  assert.equal(result.stdout, JSON.stringify(expected, null, 2) + '\n');
});

test('concurrent intake processes cannot replace the same receipt', async t => {
  const f = fixture(t);
  const results = await Promise.all([f.record('first\n'), f.record('second\r\n')]);
  const [winner, loser] = results.sort((a, b) => a.status - b.status);
  assert.equal(winner.status, 0, winner.stderr);
  assert.equal(winner.stderr, '');
  assert.deepEqual(loser, {
    status: 73,
    stdout: '',
    stderr: 'Error: This task already has an intake record. Inspect it and preview changes without --record.\n',
  });
  assert.equal(fs.readFileSync(f.receipt, 'utf8'), winner.stdout);
  assert.ok(['first\n', 'second\r\n'].map(digest).includes(JSON.parse(winner.stdout).source.sha256));
  assert.equal(fs.statSync(f.receipt).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(f.records), [path.basename(f.receipt)]);
});

test('intake retains a destination confirmation and refuses rewritten bytes', t => {
  const f = fixture(t);
  const intake = ['--intake', f.receipt];
  const destination = { target: 'fixture/review', base: 'release/draft' };
  const chosen = ['--target', destination.target, '--base', destination.base];
  assert.equal(f.run('intake', [...f.args, '--record'], 'work item').status, 0);
  const original = fs.readFileSync(f.receipt);
  assert.equal(f.run('destination', ['confirm', ...intake, ...chosen]).status, 0);
  const show = ['show', ...intake];
  const confirmed = f.run('destination', show);
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.deepEqual(JSON.parse(confirmed.stdout), {
    destination, intakeSha256: digest(original), source: 'confirmation', publicationAuthority: 'not_granted',
  });
  const confirmationName = fs.readdirSync(f.records).find(name => name.startsWith(f.task + '.destination@'));
  assert.ok(confirmationName);
  fs.appendFileSync(path.join(f.records, confirmationName), '\n');
  assert.deepEqual(f.run('destination', show), {
    status: 64,
    stdout: '',
    stderr: 'Error: Destination confirmation does not match the original intake.\n',
  });
  assert.deepEqual(fs.readFileSync(f.receipt), original);
});
