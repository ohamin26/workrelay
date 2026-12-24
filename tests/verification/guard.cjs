'use strict';

// Preload this only from the test adapter. No environment-controlled clock
// or test hooks are present in the built CLI.
const epoch = process.env.WORKRELAY_TEST_VERIFICATION_EPOCH;
if (epoch) {
  const Original = Date;
  const now = Number(epoch) * 1000;
  global.Date = class extends Original {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
}
if (process.argv[2] === 'status') {
  const deny = () => process.exit(91);
  const fs = require('node:fs');
  const path = require('node:path');
  const native = require(path.join(path.dirname(process.argv[1]), 'flock.node'));
  require.cache[require.resolve(path.join(path.dirname(process.argv[1]), 'flock.node'))].exports =
    { ...native, tryExclusiveLock: deny };
  for (const [library, names] of [
    ['node:child_process', ['exec', 'execFile', 'spawn', 'fork', 'execSync', 'execFileSync', 'spawnSync']],
    ['node:net', ['connect', 'createConnection', 'createServer']],
    ['node:dgram', ['createSocket']],
    ['node:fs', ['writeFileSync', 'renameSync', 'unlinkSync', 'mkdirSync', 'linkSync', 'appendFileSync']],
  ]) {
    for (const name of names) require(library)[name] = deny;
  }
  require('node:net').Socket.prototype.connect = deny;
  const open = fs.openSync;
  fs.openSync = (file, flags, ...args) => {
    if (typeof flags === 'number' ? flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT |
        fs.constants.O_TRUNC | fs.constants.O_APPEND) : flags && flags !== 'r') deny();
    return open(file, flags, ...args);
  };
  require('node:module').syncBuiltinESMExports();
}
