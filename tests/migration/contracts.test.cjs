'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { suites, invalid, targets, compare } = require('./contracts.cjs');

const scripts = path.resolve(__dirname, '../../skills/workrelay/scripts');
const commands = fs.readdirSync(scripts).filter(f => f.endsWith('.rb')).map(f => f.slice(0, -3)).sort();

test('shipped commands and full legacy suites have explicit mappings', () => {
  const manifest = fs.readFileSync(path.resolve(__dirname, '../workrelay/run.sh'), 'utf8');
  const legacy = [...manifest.matchAll(/^\s*test-([\w-]+)\.rb\b/gm)].map(match => match[1]);
  assert.equal(legacy.length, 20);
  assert.equal(commands.length, 13);
  assert.deepEqual(Object.keys(suites).sort(), legacy.sort());
  assert.deepEqual([...new Set(Object.values(suites).flat())].sort(), commands);
  assert.deepEqual(Object.keys(invalid).sort(), commands);
  for (const name of legacy) {
    assert.ok(suites[name].length);
    assert.ok(fs.statSync(path.join(__dirname, '../workrelay/test-' + name + '.rb')).isFile());
  }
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
    function reject(runtime, args) {
      const result = spawnSync(runtime, args, {
        cwd: tmp, input: '', encoding: 'utf8', timeout: 10000,
        env: { HOME: tmp, PATH: bin + path.delimiter + process.env.PATH }
      });
      assert.ifError(result.error);
      assert.deepEqual({ code: result.status, stdout: result.stdout, stderr: result.stderr,
        files: fs.readdirSync(tmp) }, {
        code: command === 'merge' ? 1 : 64, stdout: '', stderr: invalid[command] + '\n', files: ['bin']
      });
    }
    reject('ruby', [path.join(scripts, command + '.rb')]);
    const candidate = process.env.WORKRELAY_MIGRATION_LOCAL_RUNTIME;
    if (candidate) reject(process.execPath, [path.resolve(candidate), command]);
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
