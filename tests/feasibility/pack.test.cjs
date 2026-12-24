'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { pack } = require('../../scripts/pack-candidates.cjs');
const { bundleNotices } = require('../../scripts/build-candidates.cjs');

test('runtime builds reject bundled dependencies and unresolved non-builtin imports', () => {
  const inspect = (inputs, path) => bundleNotices({
    metafile: { outputs: { 'workrelay.cjs': { inputs, imports: [{ path }] } } }
  });
  assert.equal(inspect({}, 'node:fs'), 'No bundled third-party modules.\n');
  assert.throws(() => inspect({}, 'external-package'), /Unexpected external module/);
  assert.throws(() => inspect({ 'node_modules/example/index.js': { bytesInOutput: 1 } }, 'node:fs'),
    /Unexpected bundled dependency/);
});

function temp(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-install-probe-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function directory(...parts) {
  const dir = path.join(...parts);
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

test('the project type check rejects an invalid assignment under strict null checking', t => {
  const root = temp(t);
  // Inherit the actual compiler flags while keeping this broken fixture out of src.
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({
    extends: path.resolve(__dirname, '../../tsconfig.json'), compilerOptions: { types: [] },
    include: ['fault.ts']
  }));
  fs.writeFileSync(path.join(root, 'fault.ts'), 'export const invalid: string = null;\n');
  const check = spawnSync(path.resolve(__dirname, '../../node_modules/.bin/tsc'),
    ['--noEmit', '--project', root, '--pretty', 'false'], { encoding: 'utf8', timeout: 30000 });
  assert.ifError(check.error);
  assert.notEqual(check.status, 0);
  assert.match(check.stdout + check.stderr, /fault\.ts.*TS2322/);
});

test('missing bundle and references outside the allowlist cannot be staged', t => {
  const root = temp(t);
  const build = directory(root, 'build');
  fs.cpSync(path.resolve(__dirname, '../../.candidate/common'), path.join(build, 'common'), { recursive: true });
  const folder = directory(build, 'direct');
  const file = path.join(folder, 'workrelay.cjs');
  assert.throws(() => pack('direct', root, build), /ENOENT.*workrelay\.cjs/);
  fs.symlinkSync(__filename, file);
  assert.throws(() => pack('direct', root, build), /regular input/);
  assert.deepEqual(fs.readdirSync(root), ['build']);
});

const engine = 'direct';
test(engine + ' tarball is reproducible and self-contained for both agent homes', t => {
  const root = temp(t);
  const archive = pack(engine, root);
  const second = pack(engine, directory(root, 'repeat'));
  assert.ok(fs.readFileSync(archive).equals(fs.readFileSync(second)), 'archive bytes differ');
  const unpack = directory(root, 'unpacked');
  execFileSync('tar', ['-xzf', archive, '-C', unpack]);
  const pkg = path.join(unpack, 'package');
  const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json')));
  assert.equal(manifest.private, true);
  for (const key of ['scripts', 'dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    assert.equal(manifest[key], undefined);
  }

  // The installer gets no Ruby, helper tools, module search path or existing agent config.
  const empty = directory(root, 'empty-path');
  const homes = ['codex', 'claude-code'].map(agent => {
    const home = directory(root, agent);
    const env = { HOME: home, PATH: empty };
    execFileSync(process.execPath, ['--no-global-search-paths', path.join(pkg, 'bin/workrelay.cjs'), 'init', '--agent', agent],
      { cwd: home, env });
    const host = agent === 'codex' ? '.codex' : '.claude';
    assert.deepEqual(fs.readdirSync(home), [host]);
    return { home, env, root: path.join(home, host, 'skills/workrelay') };
  });
  fs.rmSync(unpack, { recursive: true });
  for (const host of homes) {
    const rt = path.join(host.root, 'runtime');
    assert.deepEqual(fs.readdirSync(host.root).sort(), ['LICENSE', 'SKILL.ko.md', 'SKILL.md', 'runtime']);
    assert.deepEqual(fs.readdirSync(rt).sort(), ['NOTICE.txt', 'flock.node', 'lock.cjs', 'workrelay.cjs']);
    const notice = fs.readFileSync(path.join(rt, 'NOTICE.txt'), 'utf8');
    assert.equal(notice, 'No bundled third-party modules.\n');
    const records = directory(host.home, 'state');
    // Keep fsync available. A clean HOME, no global paths and no ancestor
    // node_modules make missing bundled dependencies observable at startup.
    for (let dir = rt; ; dir = path.dirname(dir)) {
      assert.equal(fs.existsSync(path.join(dir, 'node_modules')), false, dir);
      if (dir === path.dirname(dir)) break;
    }
    const run = (...args) => execFileSync(process.execPath, ['--no-global-search-paths', ...args],
      { cwd: host.home, env: host.env, timeout: 15000, encoding: 'utf8', stdio: 'pipe' });
    const probe = path.join(rt, 'workrelay.cjs');
    assert.equal(fs.readFileSync(probe, 'utf8').includes(path.resolve(__dirname, '../..')), false);
    assert.equal(JSON.parse(run(probe, 'start', records)).state, 'waiting');
    assert.equal(JSON.parse(run(probe, 'resume', records)).state, 'complete');
    assert.equal(run('-e', 'require(process.argv[1]).withTaskLock(process.argv[2],"sample",()=>console.log("locked"))',
      path.join(rt, 'lock.cjs'), records).trim(), 'locked');
    t.diagnostic(JSON.stringify({ engine, host: path.basename(host.home),
      archiveBytes: fs.statSync(archive).size, runtimeBytes: fs.statSync(probe).size }));
  }
});
