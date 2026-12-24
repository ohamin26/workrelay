'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const scripts = path.resolve(__dirname, '../../skills/workrelay/scripts');
const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const task = 'storage-interop';
const requestText = '원문 보존\r\n두 번째 줄\n';
const target = { target: 'fixture/interop', base: 'work/draft' };
const scope = { id: 'scope', kind: 'scope', required: true, method: '문서 확인', outcome: '항목 포함' };
const notes = {
  task, decisions: ['초안 유지'], failures: [], remaining: [],
  additionalRequirements: [], lastCheck: '기록 준비', lastRun: null, nextAction: '검사 실행',
};

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-storage-')));
  const records = path.join(root, 'records');
  const workspace = path.join(root, 'workspace');
  const bin = path.join(root, 'bin');
  for (const dir of [records, workspace, bin]) fs.mkdirSync(dir, { mode: 0o700 });
  const unexpected = path.join(root, 'unexpected-tools');
  t.after(() => {
    try {
      assert.equal(fs.existsSync(unexpected), false, 'Storage command attempted to run an external tool');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  for (const name of ['git', 'gh', 'codex', 'claude', 'curl', 'ssh', 'pstack', 'tmux']) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nprintf "%s\\n" "${0##*/}" >> "$UNEXPECTED"\nexit 93\n', { mode: 0o700 });
  }
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, HOME: root, TZ: 'UTC',
    LANG: 'C.UTF-8', UNEXPECTED: unexpected,
  };
  function cli(runtime, command, args, expectedStatus = 0) {
    const binary = runtime === 'ruby' ? 'ruby' : process.execPath;
    const entry = runtime === 'ruby' ? [path.join(scripts, command + '.rb')] : [candidate, command];
    const result = spawnSync(binary, [...entry, ...args], {
      env, cwd: workspace, encoding: 'utf8', timeout: 15_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, expectedStatus, `${runtime} ${command} ${args[0]}\n${result.stderr}`);
    if (expectedStatus === 0 || expectedStatus === 1) assert.equal(result.stderr, '');
    else {
      assert.match(result.stderr, /^Error:/);
      assert.equal(result.stdout, '');
    }
    assert.doesNotMatch(result.stdout + result.stderr, /원문 보존/);
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  function write(name, data) {
    const file = path.join(root, name);
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data) + '\n', { mode: 0o600 });
    return file;
  }
  function recordPath(suffix) {
    return path.join(records, `${task}.${suffix}`);
  }
  function read(suffix) {
    const file = recordPath(suffix);
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile());
    assert.equal(stat.mode & 0o777, 0o600, suffix);
    return fs.readFileSync(file);
  }
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'storage-interop', version: '1.0', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'implementer', verifier: 'independent verifier' },
    verification: [{ method: '원문 확인', outcome: '변경 없음' }],
    defaults: { target: 'fixture/suggested', base: 'main' },
  });
  const request = write('request.txt', requestText);
  const criteria = write('criteria.json', [scope]);
  const intake = ['--intake', recordPath('intake.json')];
  const context = [...intake, '--request', request];
  const notesPath = write('notes.json', notes);
  const intakeInputs = ['--profile', profile, '--task', task, '--file', request];
  const prepare = ['prepare', ...intakeInputs, '--criteria', criteria, '--record'];
  return { cli, write, read, recordPath, request, criteria, intake, context, notesPath, intakeInputs, prepare };
}

test('Node checkpoints a Ruby legacy intake and refuses an ambiguous verification history', t => {
  const f = fixture(t);
  const source = f.cli('ruby', 'intake', f.intakeInputs);
  // The 0.1.0 receipt predates receiptSchemaVersion. Keep the newline and
  // indentation distinct so the plan must use the file bytes for the digest.
  delete source.receiptSchemaVersion;
  source.skillVersion = '0.1.0';
  const original = JSON.stringify(source, null, 4) + '\r\n';
  fs.writeFileSync(f.recordPath('intake.json'), original, { mode: 0o600 });
  f.cli('ruby', 'route', f.intake);
  const plan = f.cli('node', 'verify', ['plan', ...f.intake, '--criteria', f.criteria]);
  const rawPlan = f.read('verification-plan.json');
  assert.equal(JSON.parse(rawPlan).intakeSha256, sha256(original));
  assert.equal(plan.planSha256, sha256(rawPlan));
  const results = f.write('results.json', {
    planSha256: plan.planSha256, revision: '1'.repeat(40), state: 'completed', nextAction: '',
    checks: plan.criteria.map(({ id }) => ({ id, status: 'pass', evidence: '별도 검사 통과' })),
  });
  const recorded = f.cli('ruby', 'verify', ['record', ...f.intake, '--run', 'observed', '--results', results]);
  assert.equal(recorded.state, 'completed');

  const savedNotes = { ...notes, lastRun: 'observed' };
  const notesFile = f.write('notes.json', savedNotes);
  assert.deepEqual(f.cli('node', 'manage', ['save', ...f.context, '--notes', notesFile]), { status: 'saved' });
  assert.deepEqual(f.cli('ruby', 'manage', ['recover', ...f.context]), {
    status: 'recovered', notes: savedNotes, plan: { ...plan, planVersion: 1 },
  });
  const saved = f.read('checkpoint.json');
  const run = JSON.parse(f.read('observed.verification.json'));
  const peer = { ...run, run: 'peer', priorRunCount: 1 };
  fs.writeFileSync(f.recordPath('peer.verification.json'), JSON.stringify(peer) + '\n', { mode: 0o600 });
  f.cli('ruby', 'manage', ['recover', ...f.context], 64);
  f.cli('node', 'manage', ['recover', ...f.context], 64);
  const peerNotes = f.write('notes.json', { ...notes, lastRun: 'peer' });
  for (const runtime of ['ruby', 'node']) {
    f.cli(runtime, 'manage', ['save', ...f.context, '--notes', peerNotes], 64);
  }
  assert.deepEqual(f.read('checkpoint.json'), saved);
});

for (const [writer, reader] of [['ruby', 'node'], ['node', 'ruby']]) {
  test(`${writer} prepares a task and ${reader} resumes the original bytes and approvals`, t => {
    const f = fixture(t);
    const call = (command, args, status) => f.cli(writer, command, args, status);
    const resume = (command, args, status) => f.cli(reader, command, args, status);
    const prepared = call('manage', f.prepare);
    assert.equal(prepared.status, 'prepared');
    assert.equal(prepared.intake, f.intake[1]);
    assert.equal(prepared.plan.planVersion, 1);
    assert.equal(prepared.plan.planSha256, sha256(f.read('verification-plan.json')));
    assert.deepEqual(resume('manage', f.prepare), prepared);

    const receiptBytes = f.read('intake.json');
    const receiptSha = sha256(receiptBytes);
    assert.equal(JSON.parse(receiptBytes).source.sha256, sha256(requestText));
    const executionSha = sha256(f.read('execution.json'));
    assert.equal(JSON.parse(f.read('execution-seal.json')).executionSha256, executionSha);
    assert.equal(resume('route', f.intake).intakeSha256, receiptSha);
    assert.deepEqual(resume('request', ['recover', ...f.intake], 1), { status: 'unavailable' });
    assert.deepEqual(call('request', ['retain', ...f.intake, '--file', f.request]), { status: 'retained' });
    assert.deepEqual(resume('request', ['recover', ...f.intake]), { status: 'matched' });
    assert.deepEqual(f.read('request.txt'), Buffer.from(requestText, 'utf8'));

    assert.deepEqual(call('destination', ['confirm', ...f.intake, '--target', target.target, '--base', target.base]),
      { status: 'confirmed', publicationAuthority: 'not_granted' });
    assert.deepEqual(resume('destination', ['show', ...f.intake]), {
      destination: target, intakeSha256: receiptSha, source: 'confirmation', publicationAuthority: 'not_granted',
    });
    assert.deepEqual(call('manage', ['save', ...f.context, '--notes', f.notesPath]), { status: 'saved' });
    assert.deepEqual(resume('manage', ['recover', ...f.context]), {
      status: 'recovered', notes, plan: prepared.plan,
    });

    const initialCheckpoint = f.read('checkpoint.json');
    let current = prepared.plan;
    const pins = [];
    for (const [nextWriter, nextReader] of [[resume, call], [call, resume]]) {
      const nextVersion = current.planVersion + 1;
      // Keep a non-alphabetical key order and different whitespace to verify the
      // compact proposal digest and persisted plan digest bind different bytes.
      const change = {
        summary: '범위 재확인', criteria: [{ ...scope, outcome: `승인된 항목 "${nextVersion}"` }],
        previousPlanSha256: current.planSha256, reason: '요청 변경',
      };
      const changeFile = f.write('change.json', JSON.stringify(change, null, 4) + '\r\n');
      const proposalArgs = ['propose', ...f.intake, '--change', changeFile];
      const proposal = nextReader('verify', proposalArgs);
      assert.equal(proposal.proposalSha256, sha256(JSON.stringify(change)));
      assert.deepEqual(nextWriter('verify', proposalArgs), proposal);
      const approvalRef = `approval-${nextVersion}`;
      const revisedNotes = { ...notes, nextAction: `계획 ${nextVersion} 적용` };
      const revise = [
        'change', ...f.context, '--change', changeFile, '--approval-ref', approvalRef,
        '--notes', f.write('notes.json', revisedNotes),
      ];
      nextWriter('manage', [...revise, '--approve-change', '0'.repeat(64)], 64);
      assert.deepEqual(nextReader('verify', ['current', ...f.intake]), current);
      const approval = [...revise, '--approve-change', proposal.proposalSha256];
      f.write('notes.json', { ...revisedNotes, task: 'wrong-task' });
      nextWriter('manage', approval, 64);
      assert.deepEqual(nextReader('verify', ['current', ...f.intake]), current);
      f.write('notes.json', revisedNotes);
      const revised = nextWriter('manage', approval);
      assert.equal(revised.status, 'changed');
      const revisionName = `verification-plan@${nextVersion}.json`;
      const rawRevision = f.read(revisionName);
      const pin = sha256(rawRevision);
      assert.deepEqual(JSON.parse(rawRevision).userApproval, {
        proposalSha256: proposal.proposalSha256, reference: approvalRef,
      });
      assert.equal(revised.plan.planSha256, pin);
      assert.equal(revised.plan.planVersion, nextVersion);
      pins.push(pin);
      assert.equal(f.read('approved-plans.sha256').toString(), pins.join('\n') + '\n');
      assert.deepEqual(nextReader('manage', ['recover', ...f.context]), {
        status: 'recovered', notes: revisedNotes, plan: revised.plan,
      });
      assert.deepEqual(nextReader('checkpoint', ['resume', ...f.intake]), {
        status: 'recovered', publicationAuthority: 'not_granted',
      });
      nextReader('manage', approval, 64);
      assert.deepEqual(f.read(revisionName), rawRevision);
      current = revised.plan;
    }
    assert.deepEqual(f.read('intake.json'), receiptBytes);
    const currentCheckpoint = f.read('checkpoint.json');
    assert.notDeepEqual(currentCheckpoint, initialCheckpoint);
    assert.deepEqual(JSON.parse(currentCheckpoint), {
      schemaVersion: 1, intakeSha256: receiptSha, executionSha256: executionSha,
      planSha256: current.planSha256, notes: { ...notes, nextAction: '계획 3 적용' },
    });

    const recover = ['recover', ...f.context];
    fs.writeFileSync(f.request, requestText.replace('\r\n', '\n'));
    resume('manage', recover, 64);
    fs.writeFileSync(f.request, requestText);
    fs.writeFileSync(f.recordPath('execution.json'), '\n', { flag: 'a' });
    resume('manage', recover, 64);
    assert.deepEqual(f.read('checkpoint.json'), currentCheckpoint);
  });

  test(`${reader} refuses partial or changed plan history written by ${writer}`, t => {
    const f = fixture(t);
    const prepared = f.cli(writer, 'manage', f.prepare);
    const change = f.write('change.json', {
      previousPlanSha256: prepared.plan.planSha256, summary: '범위 추가', reason: '요구사항 수정',
      criteria: [{ ...scope, outcome: '새 항목 포함' }],
    });
    const proposal = f.cli(writer, 'verify', ['propose', ...f.intake, '--change', change]);
    const revision = f.cli(writer, 'manage', [
      'change', ...f.context, '--change', change, '--approve-change', proposal.proposalSha256,
      '--approval-ref', 'approval-once', '--notes', f.notesPath,
    ]);
    const rawRevision = f.read('verification-plan@2.json');
    const history = f.read('approved-plans.sha256');
    const checkpoint = f.read('checkpoint.json');
    const revisionPath = f.recordPath('verification-plan@2.json');
    const historyPath = f.recordPath('approved-plans.sha256');
    const current = ['current', ...f.intake];
    const refuseResume = () => {
      f.cli(reader, 'verify', current, 64);
      f.cli(reader, 'manage', ['recover', ...f.context], 64);
      f.cli(reader, 'manage', ['save', ...f.context, '--notes', f.notesPath], 64);
      assert.deepEqual(f.read('checkpoint.json'), checkpoint);
    };
    fs.unlinkSync(historyPath);
    refuseResume();
    assert.equal(fs.existsSync(historyPath), false);
    fs.writeFileSync(historyPath, history, { mode: 0o600 });

    fs.unlinkSync(revisionPath);
    refuseResume();
    assert.equal(fs.existsSync(revisionPath), false);
    fs.writeFileSync(revisionPath, rawRevision, { mode: 0o600 });
    fs.appendFileSync(revisionPath, '\n');
    refuseResume();
    assert.deepEqual(f.read('approved-plans.sha256'), history);
    fs.writeFileSync(revisionPath, rawRevision);
    assert.deepEqual(f.cli(reader, 'verify', current), revision.plan);

    const checkpointPath = f.recordPath('checkpoint.json');
    fs.chmodSync(checkpointPath, 0o644);
    f.cli(reader, 'manage', ['recover', ...f.context], 64);
    assert.equal(fs.lstatSync(checkpointPath).mode & 0o777, 0o644);
    fs.chmodSync(checkpointPath, 0o600);

    const backup = f.recordPath('checkpoint.saved');
    fs.renameSync(checkpointPath, backup);
    fs.symlinkSync(backup, checkpointPath);
    f.cli(reader, 'manage', ['recover', ...f.context], 64);
    f.cli(reader, 'manage', ['save', ...f.context, '--notes', f.notesPath], 64);
    assert.equal(fs.readlinkSync(checkpointPath), backup);
    assert.deepEqual(fs.readFileSync(backup), checkpoint);

    // Node requires a single link for private records.
    if (reader === 'node') {
      fs.unlinkSync(checkpointPath);
      fs.linkSync(backup, checkpointPath);
      f.cli('node', 'manage', ['recover', ...f.context], 64);
      f.cli('node', 'manage', ['save', ...f.context, '--notes', f.notesPath], 64);
      assert.equal(fs.lstatSync(checkpointPath).nlink, 2);
      assert.deepEqual(fs.readFileSync(backup), checkpoint);
    }
  });
}
