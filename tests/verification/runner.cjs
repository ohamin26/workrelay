'use strict';

const path = require('node:path');
const { withArchive } = require('../compat/legacy.cjs');

if (process.argv.length !== 3) throw Error('Expected the archived producer path.');
const runner = path.resolve(process.argv[2]);
withArchive((_, run) => {
  run('ruby', ['tests/workrelay/compat/test-runner-evidence.rb', runner]);
  run(process.execPath, ['tests/verification/runner.cjs', runner]);
});
