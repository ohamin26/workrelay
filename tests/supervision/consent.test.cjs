'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, ids } = require('./integration-fixture.cjs');

function invoke(f, mode, options = [], access = 'allowed') {
  return f.cli(...f.argv(mode, 'codex', options, 10, access));
}

for (const fault of ['revoked','changed']) {
  test('a pending approval cannot authorize launch after ' + fault, t => {
    const f = fixture(t, 'normal');
    const first = JSON.parse(invoke(f, 'run', [], 'needs_input').stdout);
    assert.ok(first.waitId);
    const approve = ['--wait', first.waitId, '--decision', 'confirmed'];
    if (fault === 'revoked') {
      assert.equal(JSON.parse(invoke(f, 'resume', [], 'denied').stdout).reason, 'permission_denied');
    } else {
      fs.appendFileSync(path.join(f.workspace,'report.md'), 'Later edits\n');
    }
    const result = invoke(f, 'resume', approve);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(f.observe(), []);
    assert.equal(f.record('journal.json').actions.length, 0);
  });
}

for (const provider of ['codex', 'claude']) {
  test(provider + ' verify-first approval resumes one full check without dispatch', t => {
    const f = fixture(t, 'normal');
    const pending = f.cli(...f.argv('run', provider, ['--verify-first'], 10, 'needs_input'));
    assert.equal(pending.status, 1);
    const initial = JSON.parse(pending.stdout);
    assert.equal(initial.reason, 'approval_required');
    assert.deepEqual(f.observe(), []);
    const args = ['--verify-first','--wait',initial.waitId,'--decision','reviewed'];
    for (let i = 0; i < 2; i++) {
      const approved = f.cli(...f.argv('resume', provider, args));
      assert.equal(approved.status, 0, approved.stderr);
      assert.equal(approved.stderr, '');
      assert.equal(JSON.parse(approved.stdout).state, 'verified');
    }
    assert.deepEqual(f.observe().map(({ stage, ids }) => [stage, ids]), [['verify', ids]]);
    assert.equal(f.verifications().length, 1);
  });
}
test('a request for help persists without replaying or sending a second notice', t => {
  const f = fixture(t, 'ask');
  const result = invoke(f, 'run');
  const wait = JSON.parse(result.stdout);
  assert.equal(wait.reason, 'needs_input');
  assert.ok(wait.waitId);
  const second = invoke(f, 'resume');
  assert.equal(second.stderr, '');
  assert.deepEqual(JSON.parse(second.stdout), wait);
  assert.deepEqual(f.observe().map(o=>o.stage), ['work']);
});
