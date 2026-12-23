'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { initial, revised, scope, files, stalePolicy, policyPath, verify } = require('./task.cjs');

test('both releases use the same four measurable criteria and an explicit policy file', () => {
  for (const requirements of [initial, revised]) {
    assert.deepEqual(Object.keys(requirements), ['api', 'cli', 'policy', 'tests']);
    for (const requirement of Object.values(requirements)) {
      assert.ok(requirement.length > 0 && requirement.length <= 750 && !requirement.includes('\n'));
    }
    assert.ok(requirements.policy.includes(policyPath));
  }
  assert.deepEqual(JSON.parse(stalePolicy), { perMajor: 1, preferStable: false });
  assert.ok(revised.policy.includes('perMajor: 2 and preferStable: true'));
  assert.ok(files.every(file => scope.includes(file)));
});

test('absent implementations fail every criterion at either stage', t => {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-plan-empty-')));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  for (const stage of ['initial', 'revised']) {
    const score = verify(work, stage);
    assert.deepEqual(Object.keys(score.failed), ['api', 'cli', 'policy', 'tests']);
    assert.equal(score.passed, 0);
    assert.equal(score.total, stage === 'initial' ? 8 : 10);
  }
});
