'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { after, before, test } = require('node:test');
const { withTaskLock, withSupervisorLock } = require('../../.candidate/common/lock.cjs');

const task = 'example-task';
let posixClient;

before(() => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-lock-client-'));
  posixClient = path.join(directory, 'posix-lock');
  execFileSync(process.env.CC || 'cc', [
    '-Wall', '-Wextra', '-Werror', path.join(__dirname, 'lock-posix.c'), '-o', posixClient,
  ]);
});

after(() => {
  if (posixClient) fs.rmSync(path.dirname(posixClient), { recursive: true, force: true });
});

function clientCommand(client, directory, kind, ...flags) {
  if (client === 'POSIX') {
    return [posixClient, [path.join(directory, task + '.' + kind + '.lock'), ...flags]];
  }
  return [process.execPath, [path.join(__dirname, 'lock-node.cjs'), directory, task, kind, ...flags]];
}

function privateDirectory(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-lock-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function attempt(client, directory, kind) {
  const [command, args] = clientCommand(client, directory, kind);
  const outcome = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 5_000,
  });
  assert.ifError(outcome.error);
  assert.equal(outcome.signal, null);
  return outcome;
}

for (const kind of ['handoff', 'supervisor']) {
  for (const [holder, contender] of [['POSIX', 'Node'], ['Node', 'POSIX']]) {
    test(`${holder} excludes ${contender} from the ${kind} inode and SIGKILL releases it`, async (context) => {
      const directory = privateDirectory(context);
      const filename = path.join(directory, `${task}.${kind}.lock`);
      const [command, args] = clientCommand(holder, directory, kind, 'hold');
      const child = spawn(command, args);
      const stopped = once(child, 'close');
      const lines = readline.createInterface({ input: child.stdout });
      let errors = '';
      child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
      try {
        const initialOutput = await Promise.race([
          once(lines, 'line', { signal: AbortSignal.timeout(5_000) }),
          stopped.then(([exit, signal]) => { throw new Error(`Lock holder stopped (${exit ?? signal}): ${errors}`); }),
        ]);
        assert.deepEqual(initialOutput, ['locked']);

        const original = fs.statSync(filename, { bigint: true });
        const blocked = attempt(contender, directory, kind);
        assert.equal(blocked.status, 75, blocked.stderr);
        assert.equal(blocked.stdout, '');

        assert.equal(child.kill('SIGKILL'), true);
        assert.deepEqual(await stopped, [null, 'SIGKILL']);

        const resumed = attempt(contender, directory, kind);
        assert.equal(resumed.status, 0, resumed.stderr);
        assert.equal(resumed.stdout, 'locked\n');
        const current = fs.statSync(filename, { bigint: true });
        assert.deepEqual([current.dev, current.ino, current.nlink, current.mode & 0o777n],
          [original.dev, original.ino, 1n, 0o600n]);
      } finally {
        lines.close();
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await stopped;
      }
    });
  }
}

for (const [kind, lock] of [['handoff', withTaskLock], ['supervisor', withSupervisorLock]]) {
  test(`${kind} rejects symlinks, nonregular files, hardlinks and incorrect modes`, async (context) => {
    const directory = privateDirectory(context);
    const filename = path.join(directory, `${task}.${kind}.lock`);
    const target = path.join(directory, 'target');
    fs.writeFileSync(target, 'keep the original bytes', { mode: 0o600 });
    const callback = () => assert.fail('Entered the protected section with an unsafe lock file.');

    fs.symlinkSync(target, filename);
    await assert.rejects(lock(directory, task, callback), { code: 'ELOOP' });
    fs.unlinkSync(filename);

    fs.mkdirSync(filename);
    await assert.rejects(lock(directory, task, callback), { code: 'EISDIR' });
    fs.rmdirSync(filename);

    fs.linkSync(target, filename);
    await assert.rejects(lock(directory, task, callback), { code: 'ERR_WORKRELAY_LOCK_UNSAFE' });
    fs.unlinkSync(filename);

    fs.writeFileSync(filename, '');
    fs.chmodSync(filename, 0o644);
    await assert.rejects(lock(directory, task, callback), { code: 'ERR_WORKRELAY_LOCK_UNSAFE' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'keep the original bytes');
  });

  test(`${kind} rejects a replaced inode after acquiring the OS lock`, async (context) => {
    const directory = privateDirectory(context);
    const filename = path.join(directory, `${task}.${kind}.lock`);
    const originalStat = fs.fstatSync;
    const stat = context.mock.method(fs, 'fstatSync', (fd, options) => {
      const result = originalStat(fd, options);
      fs.renameSync(filename, `${filename}.old`);
      fs.writeFileSync(filename, '', { mode: 0o600 });
      return result;
    });
    await assert.rejects(
      lock(directory, task, () => assert.fail('Entered with a lock on a replaced inode.')),
      { code: 'ERR_WORKRELAY_LOCK_CHANGED' },
    );
    stat.mock.restore();
    assert.equal(await lock(directory, task, () => 'replacement now locked'), 'replacement now locked');
  });
}

test('rejects directory aliases, unsafe records modes and invalid task names', async (context) => {
  const directory = privateDirectory(context);
  const alias = path.join(directory, 'subdir-alias');
  const subdirectory = path.join(directory, 'subdir');
  const callback = () => assert.fail('Entered the protected section with an unsafe path.');
  fs.mkdirSync(subdirectory);
  fs.symlinkSync(subdirectory, alias);
  await assert.rejects(withTaskLock(alias + '/', task, callback), { code: 'ERR_WORKRELAY_LOCK_UNSAFE' });
  fs.chmodSync(subdirectory, 0o770);
  await assert.rejects(withTaskLock(subdirectory, task, callback), { code: 'ERR_WORKRELAY_LOCK_UNSAFE' });
  for (const invalid of ['../another-task', 'task\n', 'A'.repeat(65)]) {
    await assert.rejects(withTaskLock(directory, invalid, callback), { code: 'ERR_WORKRELAY_LOCK_UNSAFE' });
  }
  assert.deepEqual(fs.readdirSync(subdirectory), []);
});

test('holds the lock through asynchronous completion and releases it when the callback throws', async (context) => {
  const directory = privateDirectory(context);
  const sentinel = new Error('callback failed');
  await assert.rejects(withSupervisorLock(directory, task, async () => {
    await Promise.resolve();
    await assert.rejects(withSupervisorLock(directory, task, () => assert.fail('Entered twice.')),
      { code: 'ERR_WORKRELAY_LOCK_BUSY' });
    const taskLock = await withTaskLock(directory, task, () => 'independent');
    assert.equal(taskLock, 'independent');
    throw sentinel;
  }), sentinel);
  assert.equal(await withSupervisorLock(directory, task, () => 42), 42);
});
