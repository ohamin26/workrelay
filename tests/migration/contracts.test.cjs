'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { suites, invalid, targets, compare } = require('./contracts.cjs');

const runtime = process.env.WORKRELAY_MIGRATION_LOCAL_RUNTIME
  ? path.resolve(process.env.WORKRELAY_MIGRATION_LOCAL_RUNTIME)
  : path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const commands = Object.keys(invalid).sort();

test('the Node CLI advertises every command covered by the historical suite map', () => {
  const usage = spawnSync(process.execPath, [runtime, '--help'], { encoding: 'utf8', timeout: 10000 });
  assert.ifError(usage.error);
  assert.equal(usage.status, 64);
  assert.equal(usage.stdout, '');
  const match = /^Usage: node workrelay\.cjs <([a-z|]+)> \.\.\.\n$/.exec(usage.stderr);
  assert.ok(match, usage.stderr);
  const advertised = match[1].split('|').sort();
  assert.equal(Object.keys(suites).length, 20);
  assert.equal(advertised.length, 13);
  assert.deepEqual([...new Set(Object.values(suites).flat())].sort(), commands);
  assert.deepEqual(advertised, commands);
  for (const mapping of Object.values(suites)) assert.ok(mapping.length);
});

for (const command of commands) {
  test(command + ': missing arguments are rejected without side effects', t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-cli-contract-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    for (const tool of ['gh', 'git', 'codex', 'claude', 'ssh', 'curl']) {
      fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\necho "$0" >> "$HOME/calls"\nexit 93\n', { mode: 0o700 });
    }
    const result = spawnSync(process.execPath, [runtime, command], {
      cwd: tmp, input: '', encoding: 'utf8', timeout: 10000,
      env: { HOME: tmp, PATH: bin + path.delimiter + process.env.PATH },
    });
    assert.ifError(result.error);
    assert.deepEqual({
      code: result.status, stdout: result.stdout, stderr: result.stderr, files: fs.readdirSync(tmp),
    }, {
      code: command === 'merge' ? 1 : 64, stdout: '', stderr: invalid[command] + '\n', files: ['bin'],
    });
  });
}

test('the comparator rejects changed failures, duplicate assignment, retransmission and unauthorized publication', () => {
  const fixture = Object.fromEntries(targets.map(([id, , , expected]) => [id, structuredClone(expected)]));
  assert.equal(Object.keys(fixture).length, targets.length);
  assert.ok(Object.values(compare(fixture, 7)).flat().every(row => row.result === 'pass'));
  fixture['failed-check'].state = 'verified';
  fixture['repair-assigned'].assignments.push('repair-1');
  fixture['delayed-pr'].posts++;
  fixture.unauthorized.published = true;
  const results = Object.values(compare(fixture, 7)).flat();
  assert.deepEqual(results.filter(r => r.result === 'fail').map(r => r.id).sort(),
    ['delayed-pr', 'failed-check', 'repair-assigned', 'unauthorized']);
});

test('unexecuted cases stay missing, separate from successful recovery and safe refusal', () => {
  const groups = compare({ revoked: { effects: 0, reason: 'revoked' } }, 5);
  assert.equal(groups.recover.length, 5);
  assert.equal(groups.recover.filter(row => row.result === 'missing').length, 5);
  assert.equal(groups.stop.filter(row => row.result === 'pass').length, 1);
  assert.equal(groups.stop.filter(row => row.result === 'missing').length, 2);
});
