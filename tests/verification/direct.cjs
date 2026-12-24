'use strict';

const path = require('node:path');
const { execFileSync } = require('node:child_process');
const runtime = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const env = { ...process.env, WORKRELAY_MIGRATION_LOCAL_RUNTIME: runtime };
execFileSync(process.execPath, [
  '--test', '--test-name-pattern=^local CLI contract ', 'tests/migration/local.test.cjs',
], { env, stdio: 'inherit' });
