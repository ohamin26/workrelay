'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.argv.length !== 3) throw Error('Expected the archived producer path.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-proof-'));
const calls = path.join(root, 'calls');
try {
  execFileSync('ruby', [
    '-r', path.join(__dirname, '../storage/legacy-cli.rb'),
    path.join(__dirname, '../workrelay/compat/test-runner-evidence.rb'), process.argv[2],
  ], {
    env: { ...process.env, TEST_CALLS: calls, TEST_NODE: process.execPath,
      TEST_CANDIDATE: path.resolve(__dirname, '../../.candidate/common/workrelay.cjs') },
    stdio: 'inherit',
  });
  const recorded = new Set(fs.readFileSync(calls, 'utf8').trim().split('\n'));
  for (const command of ['intake', 'route', 'verify', 'feedback']) assert.ok(recorded.has(command), command);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
