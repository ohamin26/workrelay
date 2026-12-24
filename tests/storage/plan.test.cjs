'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const scripts = path.resolve(__dirname, '../../skills/workrelay/scripts');
const candidate = process.env.WORKRELAY_MIGRATION_LOCAL_RUNTIME ||
  path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const task = 'migration-plan';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const scope = { id: 'report-scope', kind: 'scope', required: true, method: 'Compare', outcome: '원문 보존' };
const check = { id: 'report-format', kind: 'behavior', required: false, method: 'Read', outcome: '인용 확인' };

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-plan-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(name, value) {
    const file = path.join(root, name);
    fs.writeFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 });
    return file;
  }
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'report-profile', version: '1.0', sources: ['file'], recordsDir: '.',
    workspace: { mode: 'directory', path: '.' }, roles: { implementer: 'author', verifier: 'reviewer' },
    verification: [{ method: 'Inspect the report', outcome: 'Source references are present' }],
  });
  const original = write('request.json', '검토할 내용\n');
  const criteria = write('criteria.json', [scope, check]);
  const receipt = path.join(root, task + '.intake.json');
  function run(runtime, command, args, status = 0) {
    const legacy = runtime === 'ruby';
    const result = spawnSync(legacy ? 'ruby' : process.execPath, [
      ...(legacy ? [path.join(scripts, command + '.rb')] : [candidate, command]), ...args,
    ], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, status, result.stderr);
    if (status === 0) {
      assert.equal(result.stderr, '');
      return JSON.parse(result.stdout);
    }
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.startsWith('Error: '));
    assert.ok(!result.stderr.includes(root));
    return result.stderr;
  }
  run('ruby', 'intake', ['--profile', profile, '--task', task, '--file', original, '--record']);
  function verify(runtime, command, args = [], status = 0) {
    return run(runtime, 'verify', [command, '--intake', receipt, ...args], status);
  }
  function read(name) {
    const file = path.join(root, task + '.' + name);
    const stat = fs.statSync(file);
    assert.equal(stat.mode & 0o777, 0o600);
    assert.equal(stat.nlink, 1);
    return fs.readFileSync(file, 'utf8');
  }
  return { root, write, verify, read, criteria };
}

for (const initialRuntime of ['ruby', 'node']) {
  test(`${initialRuntime} plan history survives alternating Ruby and Node readers and writers`, t => {
    const { root, write, verify, read, criteria } = fixture(t);
    const otherRuntime = initialRuntime === 'ruby' ? 'node' : 'ruby';
    const original = verify(initialRuntime, 'plan', ['--criteria', criteria]);
    const originalBytes = read('verification-plan.json');
    assert.equal(sha256(originalBytes), original.planSha256);
    assert.deepEqual(verify(otherRuntime, 'current'), { planVersion: 1, ...original });

    const first = {
      reason: '서로 다른 키 순서와 \\ 역슬래시',
      previousPlanSha256: original.planSha256,
      criteria: [{ ...check, required: true }, scope],
      summary: '두 번째 결과도 필수로 확인',
    };
    const firstPath = write('change.json', first);
    const beforeProposal = fs.readdirSync(root).sort();
    const proposal = verify('ruby', 'propose', ['--change', firstPath]);
    assert.deepEqual(verify('node', 'propose', ['--change', firstPath]), proposal);
    assert.deepEqual(fs.readdirSync(root).sort(), beforeProposal);
    const firstArgs = ['--change', firstPath, '--approve-change', proposal.proposalSha256, '--approval-ref', 'decision-one'];
    const second = verify(otherRuntime, 'revise', firstArgs);
    assert.equal(second.planVersion, 2);
    assert.deepEqual(verify(initialRuntime, 'current'), second);
    assert.match(verify(otherRuntime, 'revise', firstArgs, 64), /stale parent/);

    const secondPath = write('second-change.json', {
      previousPlanSha256: second.planSha256,
      summary: '필수 조건을 원복',
      reason: '기존 범위만 재검증',
      criteria: [scope, check],
    });
    const secondProposal = verify(otherRuntime, 'propose', ['--change', secondPath]);
    const third = verify(initialRuntime, 'revise', ['--change', secondPath,
      '--approve-change', secondProposal.proposalSha256, '--approval-ref', 'decision-two']);
    assert.equal(third.planVersion, 3);
    assert.notEqual(third.planSha256, original.planSha256);
    assert.deepEqual(verify(otherRuntime, 'current'), third);
    assert.equal(read('verification-plan.json'), originalBytes);
    assert.equal(read('approved-plans.sha256'), second.planSha256 + '\n' + third.planSha256 + '\n');
    const thirdFile = path.join(root, task + '.verification-plan@3.json');
    fs.renameSync(thirdFile, thirdFile + '.moved-away');
    for (const runtime of ['ruby', 'node']) {
      assert.match(verify(runtime, 'current', [], 64), /Incomplete or ambiguous verification plan history/);
    }
  });
}

test('approval boundaries and runner warning match the existing verification plan contract', t => {
  const { write, verify, criteria } = fixture(t);
  const current = verify('node', 'plan', ['--criteria', criteria]);
  const base = {
    previousPlanSha256: current.planSha256, summary: 'Check archived runner', reason: 'Exact scope',
  };
  const runner = write('runner-change.json', { ...base, criteria: [scope, {
    ...check, required: true, runnerCommand: 'printf check',
  }] });
  const proposal = verify('ruby', 'propose', ['--change', runner]);
  assert.deepEqual(verify('node', 'propose', ['--change', runner]), proposal);
  assert.ok(proposal.runnerWarning);
  const noOp = write('reordered-change.json', { ...base, criteria: [check, scope] });
  for (const runtime of ['ruby', 'node']) {
    assert.match(verify(runtime, 'propose', ['--change', noOp], 64), /must change verification criteria/);
    assert.match(verify(runtime, 'revise', ['--change', runner, '--approve-change', proposal.proposalSha256,
      '--approval-ref', 'runner-approval'], 64), /archived runner cannot certify/);
    assert.equal(verify(runtime, 'current').planVersion, 1);
  }
});
