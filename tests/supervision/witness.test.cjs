'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const src = path.join(root, 'packages/workrelay/src');
const original = 'PRIVATE_PROMPT_410220';
const ordinaryOutput = 'PRIVATE_WORKER_OUTPUT_410220';
let build;
let program;

before(() => {
  build = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-witness-build-')));
  program = path.join(build, 'witness.cjs');
  fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(build, 'flock.node'));
  buildSync({
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: program,
    define: { WORKRELAY_BUILD_VERSION: '"witness-test"' },
    stdin: {
      resolveDir: src,
      loader: 'ts',
      contents: `
        import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
        import { join } from 'node:path';
        import { intake, parseReceipt } from './core/intake.js';
        import { binding, bindOnce } from './core/route.js';
        import { freezePlan } from './core/plan.js';
        import { line, pretty, sha256 } from './storage/files.js';
        import { recordAttempt, reserveAction, startJournal } from './storage/journal.js';
        import { witnessMain, workerTurn } from './providers/witness.js';

        async function main([command, ...args]: string[]) {
          if (command === '__witness') return witnessMain(args);
          const [base, provider, timeout] = args;
          const specFile = join(base!, 'spec.json');
          if (command === 'prepare') {
            const records = join(base!, 'records');
            const workspace = join(base!, 'workspace');
            mkdirSync(records, { mode: 0o700 });
            mkdirSync(workspace, { mode: 0o700 });
            const criteria = [
              { id: 'check', kind: 'behavior', required: true, method: 'Inspect', outcome: 'Expected' },
              { id: 'scope', kind: 'scope', required: true, method: 'Inspect files', outcome: 'Scope holds' },
            ];
            const input = join(base!, 'input.txt');
            const profile = join(base!, 'profile.json');
            writeFileSync(input, 'Synthetic request.');
            writeFileSync(profile, line({ schemaVersion: 1, id: 'witness', version: '1', sources: ['file'],
              workspace: { mode: 'directory', path: workspace }, recordsDir: records,
              roles: { implementer: 'writer', verifier: 'reviewer' },
              verification: [{ method: 'Inspect', outcome: 'Expected' }] }));
            const task = 'witness';
            const receipt = intake(['--profile', profile, '--task', task, '--file', input]);
            const taskInput = parseReceipt(receipt, records, task + '.intake.json');
            const route = binding({}, taskInput);
            const run = await startJournal({ records, task, intakeSha256: taskInput.sha256,
              executionSha256: sha256(pretty(route)), intake: receipt });
            bindOnce(taskInput, route);
            const plan = freezePlan(taskInput, line(criteria));
            const allowed = () => true;
            const action = await reserveAction(run, { slot: 'work', kind: 'start', retryOf: null,
              target: { revision: '1'.repeat(40), planSha256: plan.planSha256 } }, allowed);
            const attempt = await recordAttempt(run, action.id, allowed);
            writeFileSync(specFile, line({ records, task, workspace, attempt: attempt.id, provider, timeout: Number(timeout) }));
            return;
          }
          const spec = JSON.parse(readFileSync(specFile, 'utf8'));
          const controller = new AbortController();
          process.on('SIGTERM', () => controller.abort());
          const output = await workerTurn(spec, command === 'observe' ? null : ${JSON.stringify(original)}, controller.signal);
          process.stdout.write(line(output));
        }
        main(process.argv.slice(2)).catch(error => {
          process.stderr.write(String(error.message) + '\\n');
          process.exitCode = 1;
        });
      `,
    },
  });
});

after(() => { if (build) fs.rmSync(build, { recursive: true, force: true }); });

const double = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { basename } = path;
const start = Date.now();
const session = 'd7b33c81-6e31-446d-811c-75994912f0d2';
const emit = value => console.log(JSON.stringify(value));
process.stdin.setEncoding('utf8');
let prompt = '';
process.stdin.on('data', data => { prompt += data; });
process.stdin.on('end', () => {
  if (prompt !== ${JSON.stringify(original)}) process.exit(65);
  fs.appendFileSync('started', String(process.pid) + '\\n');
  const codex = basename(process.argv[1]) === 'codex';
  const noSession = fs.existsSync('no-session');
  if (codex && !noSession) emit({ type: 'thread.started', thread_id: session });
  if (fs.existsSync('interrupt')) return process.kill(process.pid, 'SIGTERM');
  const gate = setInterval(() => {
    if (!fs.existsSync('release')) {
      if (Date.now() >= start + 9000) process.exit(1);
      return;
    }
    clearInterval(gate);
    if (codex) {
      emit({ type: 'item.completed', item: { type: 'agent_message', text: ${JSON.stringify(ordinaryOutput)} } });
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'WORKRELAY_DONE' } });
      emit({ type: 'turn.completed' });
    } else {
      emit({ type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE',
        ...(noSession ? {} : { session_id: session }), ignored_detail: ${JSON.stringify(ordinaryOutput)} });
    }
  }, 20);
});
`;

function setup(t, provider = 'codex', timeout = 4) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-witness-test-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['codex', 'claude']) fs.writeFileSync(path.join(bin, name), double, { mode: 0o700 });
  const env = { PATH: bin, TZ: 'UTC' };
  const invoke = (command, ...args) => spawnSync(process.execPath, [program, command, base, ...args], {
    env, encoding: 'utf8', timeout: 15_000,
  });
  const prepared = invoke('prepare', provider, String(timeout));
  assert.equal(prepared.status, 0, prepared.stderr);
  const spec = JSON.parse(fs.readFileSync(path.join(base, 'spec.json'), 'utf8'));
  const record = kind => path.join(spec.records, `${spec.task}.worker-${spec.attempt}.${kind}.json`);
  const exists = name => fs.existsSync(path.join(spec.workspace, name));
  const add = name => fs.writeFileSync(path.join(spec.workspace, name), '');
  const started = async () => {
    for (let elapsed = 0; elapsed < 3500; elapsed += 25) {
      if (exists('started')) return;
      await delay(25);
    }
    assert.fail('Provider never consumed the prompt.');
  };
  const fork = command => {
    const child = spawn(process.execPath, [program, command, base], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const exit = once(child, 'close');
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    t.after(async () => {
      if (fs.existsSync(spec.workspace)) add('release');
      child.kill('SIGCONT');
      child.kill('SIGTERM');
      await exit;
    });
    return { child, exit, result: async () => {
      assert.deepEqual(await exit, [0, null]);
      return JSON.parse(stdout);
    } };
  };
  const syncResult = command => {
    const result = invoke(command);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const providerPids = () => fs.readFileSync(path.join(spec.workspace, 'started'), 'utf8').trim().split('\n').map(Number);
  return { spec, record, exists, started, add, invoke, fork, syncResult, providerPids };
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' witness survives supervisor SIGKILL and observes the original turn exactly once', async t => {
    const fixture = setup(t, provider);
    const run = fixture.fork('launch');
    await fixture.started();
    assert.ok(fs.existsSync(fixture.record('receipt')));
    run.child.kill('SIGKILL');
    assert.deepEqual(await run.exit, [null, 'SIGKILL']);

    const a = fixture.fork('observe');
    const b = fixture.fork('observe');
    fixture.add('release');
    assert.deepEqual(await Promise.all([a.result(), b.result()]), ['completed', 'completed']);
    const pids = fixture.providerPids();
    assert.equal(pids.length, 1);
    assert.throws(() => process.kill(pids[0], 0), { code: 'ESRCH' });
    for (const kind of ['launch', 'receipt', 'started', 'session', 'ack', 'finished']) {
      const file = fixture.record(kind);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      const raw = fs.readFileSync(file, 'utf8');
      assert.ok(!raw.includes(original));
      assert.ok(!raw.includes(ordinaryOutput));
    }
    assert.equal(fixture.invoke('launch').status, 1);
    assert.deepEqual(fixture.providerPids(), pids);

    const evidence = fixture.record('ack');
    const raw = fs.readFileSync(evidence, 'utf8');
    fs.writeFileSync(evidence, raw.replace('d7b33c81', 'c7b33c81'));
    assert.equal(fixture.invoke('observe').status, 1);
    assert.deepEqual(fixture.providerPids(), pids);
  });
}

test('observers wait for atomic publication to drop the temporary link', async t => {
  const fixture = setup(t);
  fixture.add('release');
  assert.equal(fixture.syncResult('launch'), 'completed');
  const temporary = fixture.record('temporary');
  fs.linkSync(fixture.record('finished'), temporary);
  const observer = fixture.fork('observe');
  await delay(250);
  assert.equal(observer.child.exitCode, null, 'two-link records must not be consumed');
  fs.unlinkSync(temporary);
  assert.equal(await observer.result(), 'completed');
  assert.equal(fixture.providerPids().length, 1);
});

test('restarting after the witness finishes recovers its cached result without another launch', async t => {
  const fixture = setup(t);
  const run = fixture.fork('launch');
  await fixture.started();
  run.child.kill('SIGSTOP');
  fixture.add('release');
  for (let elapsed = 0; elapsed < 3500 && !fs.existsSync(fixture.record('finished')); elapsed += 25) {
    await delay(25);
  }
  assert.ok(fs.existsSync(fixture.record('finished')), 'The witness did not finish independently.');
  run.child.kill('SIGKILL');
  assert.deepEqual(await run.exit, [null, 'SIGKILL']);
  assert.equal(fixture.syncResult('observe'), 'completed');
  assert.equal(fixture.providerPids().length, 1);
});

test('a recorded attempt without launch evidence can only stop', t => {
  const fixture = setup(t);
  assert.equal(fixture.syncResult('observe'), 'unknown_delivery');
  assert.equal(fixture.exists('started'), false);
  assert.equal(fs.existsSync(fixture.record('launch')), false);
});

for (const provider of ['codex', 'claude']) {
  test(provider + ' accepts completion without a provider receipt only for the attached supervisor', t => {
    const fixture = setup(t, provider);
    fixture.add('no-session');
    fixture.add('release');
    assert.equal(fixture.syncResult('launch'), 'completed');
    assert.equal(fixture.syncResult('observe'), 'unknown_delivery');
    assert.equal(fixture.invoke('launch').status, 1);
    assert.equal(fixture.providerPids().length, 1);
  });

  test(provider + ' records an observed interruption independently of a delivery receipt', t => {
    const fixture = setup(t, provider);
    fixture.add('no-session');
    fixture.add('interrupt');
    assert.equal(fixture.syncResult('launch'), 'interrupted');
    assert.equal(fixture.syncResult('observe'), 'unknown_delivery');
    assert.equal(fixture.invoke('launch').status, 1);
    const end = JSON.parse(fs.readFileSync(fixture.record('finished'), 'utf8'));
    assert.equal(end.started, true);
    assert.equal(end.code, null);
    assert.equal(end.signal, 'SIGTERM');
    assert.equal(end.sessionId, null);
    assert.equal(end.acknowledged, false);
    assert.equal(fs.existsSync(fixture.record('ack')), false);
    assert.equal(fixture.providerPids().length, 1);
  });
}

test('supervisor cancellation persists and tears down the worker', async t => {
  const fixture = setup(t, 'codex', 5);
  const run = fixture.fork('launch');
  await fixture.started();
  run.child.kill('SIGTERM');
  assert.equal(await run.result(), 'cancelled');
  assert.ok(fs.existsSync(fixture.record('cancel')));
  assert.equal(fixture.syncResult('observe'), 'cancelled');
  assert.throws(() => process.kill(fixture.providerPids()[0], 0), { code: 'ESRCH' });
});

test('timeout persists only after terminating the worker', async t => {
  const fixture = setup(t, 'claude', 1);
  assert.equal(fixture.syncResult('launch'), 'timeout');
  assert.equal(fixture.syncResult('observe'), 'timeout');
  assert.throws(() => process.kill(fixture.providerPids()[0], 0), { code: 'ESRCH' });
});
