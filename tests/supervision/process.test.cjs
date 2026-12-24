'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { buildSync } = require('esbuild');

const bundle = buildSync({
  entryPoints: [path.resolve(__dirname, '../../packages/workrelay/src/providers/process.ts')],
  platform: 'node', format: 'cjs', target: 'node22', bundle: true, write: false
}).outputFiles[0].text;

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-process-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const module = path.join(root, 'process.cjs');
  fs.writeFileSync(module, bundle);
  return { root, module, ...require(module), node: (...args) => [process.execPath, '-e', ...args] };
}

function gone(pid) {
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}

test('argv, private streams, independent environment, callbacks, and binary traffic', async t => {
  const { root, node, ManagedProcess } = fixture(t);
  const child = new ManagedProcess(root, 4);
  const fixtureCwd = path.join(root, 'alternate workspace');
  fs.mkdirSync(fixtureCwd);
  const literal = '$(touch command-was-expanded)';
  const input = Buffer.from([0, 255, 192, 12]);
  let started, group;
  const lines = [];
  const result = await child.call(node(`
    const fs = require('node:fs');
    process.stderr.write('private stderr');
    process.stdout.write(process.cwd() + '\\n' + process.argv[1] + '\\n' + process.env.TEST_ENV + '\\n');
    process.stdout.write(fs.readFileSync(0));
    process.exitCode = 7;
  `, literal), input, {
    cwd: fixtureCwd, env: { TEST_ENV: 'explicit' },
    onStart(pid, groupPid) { started = pid; group = groupPid; },
    onLine(line) { assert.ok(started); lines.push(line); },
  });
  assert.ok(started > 0 && group > 0 && started !== group);
  gone(started);
  gone(group);
  assert.equal(result.code, 7);
  assert.equal(result.signal, null);
  assert.deepEqual(lines, [fixtureCwd, literal, 'explicit']);
  assert.deepEqual(result.rawStdout, Buffer.concat([Buffer.from(lines.join('\n') + '\n'), input]));
  assert.equal(fs.existsSync(path.join(root, 'command-was-expanded')), false);

  const duplex = await child.call(node(`
    process.stdout.write('x'.repeat(200000));
    let size = 0;
    process.stdin.on('data', bytes => { size += bytes.length; });
    process.stdin.on('end', () => process.stdout.write(String(size)));
  `), 'a'.repeat(200000));
  assert.equal(duplex.stdout, 'x'.repeat(200000) + '200000');
  const early = await child.call(node("require('node:fs').closeSync(0); process.stdout.write('closed');"), 'a'.repeat(200000));
  assert.equal(early.stdout, 'closed');
});

test('input observations distinguish a completed local write from a truncated pipe and an exit', async t => {
  const { root, node, ManagedProcess } = fixture(t);
  const runner = new ManagedProcess(root, 4);
  const input = 'SYNTHETIC_WORKRELAY_WRITE';
  const trace = [];
  const options = {
    onInput: stage => trace.push(stage),
    onExit: exit => trace.push(exit),
  };
  const complete = await runner.call(node("process.stdout.write(require('node:fs').readFileSync(0))"), input, options);
  assert.equal(complete.stdout, input);
  assert.deepEqual(trace.splice(0), ['attempted', 'written', { code: 0, signal: null }]);

  const partial = await runner.call(node(`
    const chunk = Buffer.alloc(1);
    const received = require('node:fs').readSync(0, chunk);
    if (received !== 1 || chunk.toString() !== 'S') process.exit(74);
    process.kill(process.pid, 'SIGTERM');
  `), input.padEnd(8 * 1024 * 1024, '.'), options);
  assert.equal(partial.signal, 'SIGTERM');
  assert.deepEqual(trace, ['attempted', { code: null, signal: 'SIGTERM' }]);
});

test('bounded input and output, quiet failure and timeout after stdout closure', async t => {
  const { root, node, ManagedProcess, ProcessFailed, TimedOut } = fixture(t);
  const child = new ManagedProcess(root, 4);
  await assert.rejects(child.call(['unavailable-secret-executable'], ''), error =>
    error instanceof ProcessFailed && !error.message.includes('secret') && error.cause === undefined);
  await assert.rejects(child.call(node('process.stdout.write(Buffer.alloc(9 * 1024 * 1024))'), ''),
    /output exceeded the limit/);
  await assert.rejects(child.call(node("throw Error('unexpected launch')"), Buffer.alloc(9 * 1024 * 1024)),
    /input exceeded the limit/);
  const deadline = new ManagedProcess(root, 0.25);
  await assert.rejects(deadline.call(node("require('node:fs').closeSync(1); setInterval(() => {}, 1000)"), ''), TimedOut);
});

test('normal, signaled and cancelled workers stop a descendant and reap the worker', async t => {
  const { root, node, ManagedProcess, Cancelled } = fixture(t);
  const markers = [];
  for (const mode of ['normal', 'signaled', 'cancelled']) {
    for (const io of ['inherit', 'ignore']) {
      const child = new ManagedProcess(root, 5);
      const marker = path.join(root, `${mode}-${io}`);
      markers.push(marker);
      let worker;
      const result = child.call(node(`
        const { spawn } = require('node:child_process');
        const [mode, io, marker] = process.argv.slice(1);
        const pid = spawn(process.execPath, ['-e',
          "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'escaped'), 1900)", marker],
          { stdio: ['ignore', io, 'ignore'] });
        pid.unref();
        process.stdout.write('finished\\n', () => {
          if (mode === 'signaled') process.kill(process.pid, 'SIGTERM');
          if (mode === 'cancelled') setInterval(() => {}, 1000);
        });
      `, mode, io, marker), '', {
        onStart(pid) { worker = pid; },
        onLine() { if (mode === 'cancelled') child.cancel(); },
      });
      if (mode === 'cancelled') {
        await assert.rejects(result, Cancelled);
        assert.equal(child.cancelled, true);
        await assert.rejects(child.call(node("throw Error('unexpected launch')"), ''), Cancelled);
      } else {
        const status = await result;
        assert.equal(status.stdout, 'finished\n');
        assert.equal(status.signal, mode === 'signaled' ? 'SIGTERM' : null);
        assert.equal(status.code, mode === 'signaled' ? null : 0);
      }
      gone(worker);
    }
  }
  await delay(1950);
  for (const marker of markers) assert.equal(fs.existsSync(marker), false, marker);
});

test('interactive JSON framing, floats, nested work and process cleanup', async t => {
  const { root, node, ManagedProcess } = fixture(t);
  const child = new ManagedProcess(root, 4);
  const script = `
    const readline = require('node:readline');
    const lines = readline.createInterface({ input: process.stdin });
    console.log(JSON.stringify({ ready: 'x'.repeat(200000), number: 0.5 }));
    let count = 0;
    lines.on('line', line => {
      const value = JSON.parse(line);
      console.log(JSON.stringify(count++ === 0 ? { pid: process.pid, length: value.message.length } : value));
    });
    setInterval(() => {}, 1000);
  `;
  let worker;
  const answer = await child.converse(node(script), async io => {
    await io.sendJson({ message: 'y'.repeat(200000) });
    assert.deepEqual(await io.readJson(), { ready: 'x'.repeat(200000), number: 0.5 });
    const received = await io.readJson();
    worker = received.pid;
    assert.equal(received.length, 200000);
    const result = await child.call(node("process.stdout.write('independent')"), '');
    await io.sendJson({ verified: result.stdout });
    return io.readJson();
  });
  assert.deepEqual(answer, { verified: 'independent' });
  gone(worker);
});

test('interactive failures and parent deadline apply to nested children', async t => {
  const { root, node, ManagedProcess, ProcessFailed, Cancelled, Interrupted, TimedOut } = fixture(t);
  const child = new ManagedProcess(root, 4);
  const badFrames = [
    Buffer.from('[]\n'), Buffer.from('{bad}\n'), Buffer.from('{"a":{"i":1,"i":2}}\n'),
    Buffer.from('{"partial":true}'), Buffer.from([255, 10])
  ];
  for (const frame of badFrames) {
    await assert.rejects(child.converse(node(`process.stdout.write(Buffer.from(${JSON.stringify([...frame])}));`),
      io => io.readJson()), ProcessFailed);
  }
  for (const signal of ['SIGHUP', 'SIGTERM', 'SIGKILL', 'SIGINT']) {
    await assert.rejects(child.converse(node('process.kill(process.pid, process.argv[1])', signal), io => io.readJson()),
      signal === 'SIGINT' ? Cancelled : Interrupted);
  }

  const deadline = new ManagedProcess(root, 0.5);
  const marker = path.join(root, 'late');
  await assert.rejects(deadline.converse(node('setInterval(() => {}, 1000)'), async () => {
    await delay(290);
    return deadline.call(node(`setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'late'), 280)`, marker), '');
  }), TimedOut);
  await delay(350);
  assert.equal(fs.existsSync(marker), false);
});

test('the guard reaps its provider after the owner disappears', { timeout: 5000 }, async t => {
  const { root, module } = fixture(t);
  const script = `
    const { ManagedProcess } = require(process.argv[1]);
    const processOwner = new ManagedProcess(process.argv[2], 10);
    processOwner.call([process.execPath, '-e', 'setInterval(() => {}, 1000)'], '', {
      onStart(pid) { process.stdout.write(String(pid) + '\\n'); }
    }).catch(() => { process.exitCode = 1; });
  `;
  const owner = spawn(process.execPath, ['-e', script, module, root], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { if (owner.exitCode === null && owner.signalCode === null) owner.kill('SIGKILL'); });
  const worker = Number(String((await once(owner.stdout, 'data'))[0]).trim());
  assert.ok(worker > 0);
  owner.kill('SIGKILL');
  await once(owner, 'exit');
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline) {
    try { process.kill(worker, 0); }
    catch (error) {
      assert.equal(error.code, 'ESRCH');
      return;
    }
    await delay(20);
  }
  gone(worker);
});
