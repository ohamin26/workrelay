'use strict';

const { once } = require('node:events');
const { withTaskLock, withSupervisorLock } = require('../../.candidate/common/lock.cjs');

const [records, task, kind, hold] = process.argv.slice(2);
const lock = { handoff: withTaskLock, supervisor: withSupervisorLock }[kind];
if (!lock) throw new Error('Unknown test lock.');

lock(records, task, async () => {
  process.stdout.write('locked\n');
  if (hold === 'hold') {
    const released = once(process.stdin, 'end');
    process.stdin.resume();
    await released;
  }
}).catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = error.code === 'ERR_WORKRELAY_LOCK_BUSY' ? 75 : 1;
});
