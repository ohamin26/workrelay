'use strict';

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const [runtime, operation, stop] = process.argv.slice(2);

if (stop && operation !== 'start') {
  const rename = fs.renameSync;
  const sync = fs.fsyncSync;
  let replaced = false;
  fs.renameSync = (source, destination) => {
    if (destination.endsWith('.journal.json')) {
      if (stop === 'before') process.kill(process.pid, 'SIGKILL');
      replaced = true;
    }
    rename(source, destination);
  };
  fs.fsyncSync = fd => {
    sync(fd);
    if (stop === 'after' && replaced && fs.fstatSync(fd).isDirectory()) {
      process.kill(process.pid, 'SIGKILL');
    }
  };
}

const journal = require(runtime);
process.once('message', async ({ run, input }) => {
  let direct;
  try {
    const authorize = () => true;
    let value;
    if (operation === 'start') {
      const link = fs.linkSync;
      fs.linkSync = (source, destination) => {
        const guard = destination.endsWith('.intake.json');
        function runDirect() {
          const prior = spawnSync(process.execPath, input, { encoding: 'utf8', timeout: 10_000 });
          if (prior.error) throw prior.error;
          direct = { code: prior.status, signal: prior.signal };
        }
        if (guard && stop === 'direct-first') runDirect();
        link(source, destination);
        if (guard && stop === 'journal-first') runDirect();
      };
      try { value = await journal.startJournal(run); }
      finally { fs.linkSync = link; }
    } else if (operation === 'accept') {
      value = await journal.acceptDecision(run, input, authorize);
    } else {
      value = await journal.recordAttempt(run, input, authorize);
    }
    process.send({ value, direct }, () => process.disconnect());
  } catch (error) {
    process.send({ error: error.message, code: error.code, direct }, () => process.disconnect());
  }
});
process.send({ ready: true });
