'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { compareInput, restoreAfterAsync } = require('./reliability.cjs');

test('qualification compares the exact historical inputs and verdicts, including the policy defect', async () => {
  const input = '0'.repeat(64);
  const acceptance = { passed: 4, total: 11, failed: { policy: 'old defaults' } };
  const calls = [];
  const direct = (_work, options) => {
    calls.push(options);
    return { input, acceptance, audit: null };
  };
  const isolated = async () => ({ input, result: acceptance, isolated: true });
  assert.deepEqual(await compareInput('/work', '/reference', 'policy', isolated, direct),
    { input, ...acceptance, audit: null });
  assert.deepEqual(calls, [{ version: '/reference', includeAudit: false }, { includeAudit: false }]);
  await assert.rejects(compareInput('/work', '/reference', 'api', isolated, direct), /Expected injected defect/);
  await assert.rejects(compareInput('/work', '/reference', 'policy',
    async () => ({ ...await isolated(), input: '1'.repeat(64) }), direct), /input fingerprint or verdict/);
  await assert.rejects(compareInput('/work', '/reference', 'policy',
    async () => ({ ...await isolated(), isolated: false }), direct), /OS-isolated verification/);
});

test('defect injection stays in place across asynchronous grading and restores the fixture on failure', async t => {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-qualification-defect-')));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const api = path.join(work, 'index.js');
  const stray = path.join(work, 'unexpected.txt');
  fs.writeFileSync(api, 'original\n');
  for (const file of [api, stray]) {
    await assert.rejects(restoreAfterAsync(work, path.basename(file), 'defect\n', async () => {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(fs.readFileSync(file, 'utf8'), 'defect\n');
      throw Error('rejected');
    }), /rejected/);
  }
  assert.equal(fs.readFileSync(api, 'utf8'), 'original\n');
  assert.equal(fs.existsSync(stray), false);
});
