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

  test(engine + ': legacy writers cannot change pending or unconfirmed records after release', t => {
    for (const scenario of ['pending','unknown']) {
      const {log, snapshot} = create(t, engine, scenario);
      const before = snapshot();
      const legacy = spawnSync('ruby', [
        path.resolve(__dirname, '../../skills/workrelay/scripts/route.rb'),
        '--intake', path.join(log, 'compare.intake.json')
      ], {encoding:'utf8'});
      assert.equal(legacy.status, 64, legacy.stderr);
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
