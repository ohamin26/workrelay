'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { compareInput, defects, restoreAfter } = require('./reliability.cjs');

test('compares verdicts and exact input across reference, current and isolated checks', () => {
  const input = '0'.repeat(64);
  const acceptance = { passed: 4, total: 11, failed: { policy: 'old defaults' } };
  const calls = [];
  const direct = (_work, options) => {
    calls.push(options);
    return { input, acceptance, audit: null };
  };
  const result = compareInput('/work', '/reference', 'policy', {
    direct, isolated: () => ({ input, acceptance })
  });
  assert.deepEqual(calls, [{ version: '/reference', includeAudit: false }, { includeAudit: false }]);
  assert.deepEqual(result, { input, ...acceptance, audit: null });
  assert.throws(() => compareInput('/work', '/reference', 'policy', {
    direct, isolated: () => ({ input: '1'.repeat(64), acceptance })
  }), /OS isolation changed/);
  assert.throws(() => compareInput('/work', '/reference', 'api', {
    direct, isolated: () => ({ input, acceptance })
  }), /Expected injected defect to be detected/);
});

test('restores fixture bytes and removes temporary scope defects after a failed assertion', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-reliability-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const injections = defects({ 'index.js': 'old index', 'bin/semver.js': 'old CLI' });
  assert.deepEqual(Object.keys(injections), ['api', 'cli', 'policy', 'tests', 'scope']);
  fs.writeFileSync(path.join(root, 'index.js'), 'new index');
  for (const kind of ['api', 'scope']) {
    const [name, body] = injections[kind];
    assert.throws(() => restoreAfter(root, name, body, () => {
      assert.equal(fs.readFileSync(path.join(root, name), 'utf8'), body);
      throw new Error('verdict mismatch');
    }), /verdict mismatch/);
  }
  assert.equal(fs.readFileSync(path.join(root, 'index.js'), 'utf8'), 'new index');
  assert.equal(fs.existsSync(path.join(root, 'unexpected.txt')), false);
});
