'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');

test('pstack keeps the exact original guidance and rejects ambiguous YAML metadata', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-pstack-route-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plugin = path.join(root, 'plugin');
  const manifest = path.join(plugin, '.codex-plugin', 'plugin.json');
  const playbook = path.join(plugin, 'skills', 'tdd', 'SKILL.md');
  for (const dir of [path.dirname(manifest), path.dirname(playbook)]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ name: 'pstack', version: '1.2.3' }));
  const input = path.join(root, 'request.txt');
  fs.writeFileSync(input, 'Inspect the fixture.\n');
  const profile = path.join(root, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({
    schemaVersion: 1, id: 'test-route', version: '1.0.0', sources: ['file'], recordsDir: root,
    workspace: { mode: 'directory', path: root }, implementationMethod: 'pstack',
    roles: { implementer: 'writer', verifier: 'reviewer' },
    verification: [{ method: 'check fixture', outcome: 'same bytes' }],
  }));
  function cli(...args) {
    const result = spawnSync(process.execPath, [candidate, ...args], { encoding: 'utf8', timeout: 15_000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }

  const intake = cli('intake', '--profile', profile, '--task', 'test-route', '--file', input, '--record');
  assert.equal(intake.status, 0, intake.stderr);
  const args = ['route', '--intake', path.join(root, 'test-route.intake.json'),
    '--pstack-root', plugin, '--skill', 'tdd'];
  const binding = path.join(root, 'test-route.execution.json');

  for (const metadata of [
    'name: tdd\nname: other',
    'name: &selected tdd\nalias: *selected',
    'name: !!str tdd',
    '{"name":"tdd","name":"other"}',
  ]) {
    fs.writeFileSync(playbook, '---\n' + metadata + '\n---\nRun the regression.\n');
    const result = cli(...args);
    assert.equal(result.status, 64, metadata + '\n' + result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(fs.existsSync(binding), false);
  }

  const guidance = '---\nname: "tdd" # selected\ndescription: >-\n  Work with fixtures and # markers.\n' +
    '  Check before saving.\nvalidate:\n- name: configured-check-0\n' +
    '  command: cat >/dev/null && pwd -P && git rev-parse --verify HEAD && test -z\n' +
    '    "$WORKRELAY_FIXTURE_FAIL"\n---\nRun the regression.\n';
  fs.writeFileSync(playbook, guidance);
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).playbook.path, playbook);
  const inode = fs.statSync(binding).ino;
  assert.deepEqual(cli(...args).stdout, result.stdout);
  assert.equal(fs.statSync(binding).ino, inode);
  fs.appendFileSync(playbook, 'Changed guidance.\n');
  assert.equal(cli(...args).status, 73);
  assert.equal(fs.readFileSync(binding, 'utf8'), result.stdout);
});
