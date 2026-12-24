'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

function create(t, engine, scenario) {
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-invariant-')));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const log = path.join(workspace, 'log');
  const invoke = (mode, version = 1) => spawnSync(process.execPath, [
    path.resolve(__dirname, '../../.candidate/comparison', engine, 'workrelay.cjs'),
    'compare', workspace, scenario, mode, String(version),
  ], {encoding:'utf8', env: {PATH:process.env.PATH}, timeout:15_000});
  const start = invoke('start');
  assert.equal(start.signal, 'SIGKILL', start.stderr);
  const snapshot = () => Object.fromEntries(fs.readdirSync(log).sort().filter(f => !f.endsWith('.lock')).map(f => {
    const name = path.join(log, f);
    return [f, [fs.statSync(name).ino, fs.readFileSync(name, 'utf8')]];
  }));
  return {workspace, log, invoke, snapshot};
}

for (const engine of ['ts', 'tg']) {
  test(engine + ': changed failed observation blocks summary recovery and repair', t => {
    const {log, snapshot, invoke} = create(t, engine, 'verification');
    const file = path.join(log, fs.readdirSync(log).find(f => f.endsWith('.verification.json')));
    const run = JSON.parse(fs.readFileSync(file));
    run.checks[0].evidence = 'changed';
    fs.writeFileSync(file, JSON.stringify(run) + '\n');
    const before = snapshot();
    assert.notEqual(invoke('resume').status, 0);
    assert.deepEqual(snapshot(), before);
    assert.ok(!Object.keys(before).some(n => /checkpoint|repair@/.test(n)));
  });

  test(engine + ': direct Node writers cannot change pending or unconfirmed records after release', t => {
    for (const scenario of ['pending','unknown']) {
      const {log, snapshot} = create(t, engine, scenario);
      const before = snapshot();
      const direct = spawnSync(process.execPath, [
        path.resolve(__dirname, '../../.candidate/common/workrelay.cjs'), 'route',
        '--intake', path.join(log, 'compare.intake.json')
      ], {encoding:'utf8'});
      assert.equal(direct.status, 64, direct.stderr);
      assert.deepEqual(snapshot(), before);
    }
  });

  test(engine + ': v1 wait resumes in v2 without a repeated prompt or a second decision', t => {
    const {workspace, invoke, snapshot} = create(t, engine, 'approval');
    const previous = JSON.parse(snapshot()['compare.journal.json'][1]);
    const action = previous.actions.find(item => item.approval);
    assert.ok(action && !action.attempt);
    for (let i=0;i<2;i++) {
      const result = invoke('resume', 2);
      assert.equal(result.status, 0, result.stderr);
      const row = JSON.parse(result.stdout);
      assert.deepEqual([row.state,row.approvals,row.prompts,row.repairs,row.sealed], ['verified',1,1,1,true]);
      const saved = JSON.parse(snapshot()['compare.journal.json'][1]);
      assert.equal(saved.actions.find(a => a.approval).id, action.id);
    }
    const dir = path.join(workspace, 'engine');
    for (const file of fs.readdirSync(dir)) {
      const raw = fs.readFileSync(path.join(dir,file),'utf8');
      assert.doesNotMatch(raw, /Prepare the synthetic|report observations|reviewer|permission_denied/);
    }
  });
}

for (const engine of ['ts','tg']) {
  test(engine + ': resume requires a decision for the current run, wait and target', t => {
    const {workspace, snapshot, invoke} = create(t, engine, 'pending');
    const before = snapshot();
    const runId = JSON.parse(before['compare.intake.json'][1]).runId;
    const wait = JSON.parse(before['compare.journal.json'][1]).waits[0];
    const answer = { runId, waitingId:wait.id, target:wait.target, id:'approved' };
    const file = path.join(workspace, 'core', 'answer.json');
    for (const wrong of [null,{ runId:'foreign' },{ waitingId:'another' },{ target:{ ...wait.target, revision:'2'.repeat(40) } }]) {
      if (wrong) fs.writeFileSync(file, JSON.stringify({ ...answer, ...wrong }), {mode:0o600});
      const result = invoke('resume', 2);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).state, 'waiting');
      assert.deepEqual(snapshot(), before);
    }
    fs.writeFileSync(file, JSON.stringify(answer));
    for (let replay=0;replay<2;replay++) {
      const result = invoke('resume', 2);
      assert.equal(result.status, 0, result.stderr);
      const row = JSON.parse(result.stdout);
      assert.deepEqual([row.state, row.approvals, row.repairs, row.prompts], ['verified',1,1,1]);
    }
  });

  test(engine + ': lost checkpoint cannot re-enter an already active run', t => {
    const {workspace, snapshot, invoke} = create(t, engine, 'worker');
    const before = snapshot();
    const dir = path.join(workspace, 'engine');
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.json')) fs.unlinkSync(path.join(dir,name));
    }
    assert.notEqual(invoke('resume').status, 0);
    assert.deepEqual(snapshot(), before);
  });
}

test('an ahead repair phase without an assignment cannot even reserve an attempt', t => {
  const {workspace, snapshot, invoke} = create(t, 'ts', 'first');
  const before = snapshot();
  const runId = JSON.parse(before['compare.intake.json'][1]).runId;
  fs.writeFileSync(path.join(workspace, 'engine', 'ts-checkpoint.json'), JSON.stringify({runId,phase:'repair'}), {mode:0o600});
  assert.notEqual(invoke('resume').status, 0);
  assert.deepEqual(snapshot(), before);
});
