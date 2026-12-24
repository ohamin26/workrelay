'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const { invalid } = require('../migration/contracts.cjs');

for (const [suite, commands] of Object.entries({
  'portable-intake': ['intake', 'request'],
  'execution-routing': ['intake', 'route'],
  'manage': ['manage', 'verify'],
  'verification-evidence': ['verify'],
  'feedback': ['feedback', 'verify'],
  'workflow-status': ['status', 'verify'],
})) {
  test('ported entry points pass original ' + suite + ' assertions', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-adapter-'));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const calls = path.join(root, 'calls');
    const result = spawnSync('ruby', ['-r', path.join(__dirname, 'legacy-cli.rb'),
      path.join(__dirname, '../workrelay/test-' + suite + '.rb')], {
      env: { ...process.env, TEST_CALLS: calls, TEST_NODE: process.execPath, TEST_CANDIDATE: candidate },
      encoding: 'utf8', timeout: 120_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const called = new Set(fs.readFileSync(calls, 'utf8').trim().split('\n'));
    for (const cmd of commands) assert.ok(called.has(cmd), 'missing Node execution of ' + cmd);
  });
}

test('ported CLI diagnostics match the stage one contract', () => {
  for (const command of ['intake', 'request', 'destination', 'route', 'verify', 'checkpoint', 'manage', 'feedback', 'status']) {
    const r = spawnSync(process.execPath, [candidate, command], { encoding: 'utf8' });
    assert.deepEqual([r.status, r.stdout, r.stderr], [64, '', invalid[command] + '\n']);
  }
});
