'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pack } = require('../../scripts/pack-candidates.cjs');

const project = path.resolve(__dirname, '../..');
const hosts = { codex: '.codex', 'claude-code': '.claude' };
const candidates = ['codex', 'claude-code', 'both'];

function scratch() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-qualification-install-')));
}

function mkdir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function executable(name) {
  const paths = [path.dirname(process.execPath), ...(process.env.PATH ?? '').split(path.delimiter)];
  for (const directory of paths) {
    if (!path.isAbsolute(directory)) continue;
    const match = path.join(directory, name);
    try {
      fs.accessSync(match, fs.constants.X_OK);
      if (fs.statSync(match).isFile()) return fs.realpathSync(match);
    } catch { /* Continue through the caller's executable search path. */ }
  }
  throw new Error(`Expected the local ${name} executable.`);
}

function links(directory, programs) {
  mkdir(directory);
  for (const [name, file] of Object.entries(programs)) fs.symlinkSync(file, path.join(directory, name));
  return directory;
}

function buildPackages(root) {
  const artifacts = mkdir(path.join(root, 'artifacts'));
  const baseline = mkdir(path.join(artifacts, 'baseline'));
  execFileSync(process.execPath, [path.join(project, 'scripts/pack-workrelay.cjs'), '--out-dir', baseline], {
    cwd: baseline, stdio: 'pipe', timeout: 60_000,
  });
  const names = fs.readdirSync(baseline).filter(name => name.endsWith('.tgz'));
  assert.equal(names.length, 1);
  return { R: path.join(baseline, names[0]), TS: pack('qualification', artifacts) };
}

function unpack(archive, directory) {
  mkdir(directory);
  execFileSync('tar', ['-xzf', archive, '-C', directory], { cwd: directory, stdio: 'pipe', timeout: 60_000 });
  return path.join(directory, 'package');
}

function installed(home, host) {
  return path.join(home, hosts[host], 'skills/workrelay');
}

function inventory(directory, includeInodes = false) {
  const files = {};
  function walk(prefix) {
    for (const name of fs.readdirSync(path.join(directory, prefix)).sort()) {
      const relative = path.posix.join(prefix, name);
      const item = path.join(directory, relative);
      const stat = fs.lstatSync(item);
      if (stat.isDirectory()) walk(relative);
      else {
        assert.ok(stat.isFile(), `The install includes a nonregular file at ${relative}.`);
        files[relative] = { size: stat.size, mode: stat.mode & 0o777,
          sha256: createHash('sha256').update(fs.readFileSync(item)).digest('hex'),
          ...(includeInodes ? { inode: stat.ino } : {}) };
      }
    }
  }
  walk('');
  return files;
}

function size(files) {
  return Object.values(files).reduce((total, file) => total + file.size, 0);
}

function assertIsolated(directory) {
  for (let cursor = directory; ; cursor = path.dirname(cursor)) {
    assert.equal(fs.existsSync(path.join(cursor, 'node_modules')), false, cursor);
    if (cursor === path.dirname(cursor)) break;
  }
}

module.exports = { assertIsolated, buildPackages, candidates, executable, hosts, installed, inventory, links, mkdir,
  project, scratch, size, unpack };
