'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const { invalid } = require('../migration/contracts.cjs');

test('ported CLI diagnostics match the stage one contract', () => {
  for (const command of ['intake', 'request', 'destination', 'route', 'verify', 'checkpoint', 'manage', 'feedback', 'status']) {
    const r = spawnSync(process.execPath, [candidate, command], { encoding: 'utf8' });
    assert.deepEqual([r.status, r.stdout, r.stderr], [64, '', invalid[command] + '\n']);
  }
});
