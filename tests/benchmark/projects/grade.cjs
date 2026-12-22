'use strict';

// Run separately from the metered driver, in an offline, disposable sandbox.
// Only the restricted child processes load submissions. Never point this at untrusted downloads.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const isolated = process.argv[2] === '--library';
const { digest } = isolated ? {} : require('../protocol.cjs');
const { tasks, schedule, guide, source, tree, spec } = isolated ? {} : require('./protocol.cjs');

function child(pkg, ...args) {
  return spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + pkg,
    '--allow-fs-read=' + __dirname, ...args], {
    cwd: pkg, env: {}, timeout: 8000, killSignal: 'SIGKILL', encoding: 'utf8'
  });
}
const isCLI = id => id.startsWith('cli-') || id === 'legacy-cli';

async function failures(checks, include) {
  const failed = [];
  for (const [id, check] of Object.entries(checks)) {
    if (!include(id)) continue;
    try { await check(); } catch { failed.push(id); }
  }
  return failed;
}

async function library(task, pkg) {
  const { checks } = require('./' + task + '.cjs');
  const results = await checks({ pkg });
  console.log(JSON.stringify(await failures(results, id => !isCLI(id))));
}

function inScope(original, candidate, files) {
  const keys = new Set([...Object.keys(original), ...Object.keys(candidate)]);
  return [...keys].every(key => files.includes(key) || key === 'test.cjs' || original[key] === candidate[key]);
}

async function grade(row, dir) {
  const { task, arm } = row;
  const { files, checks, request } = spec(task);
  const work = path.join(dir, 'work');
  const original = { ...source(task), 'request.txt': request };
  assert.equal(digest(original), row.input);
  if (arm === 'B') original['AGENTS.md'] = guide;
  const final = tree(work);
  assert.equal(digest(final), row.artifact);
  const scope = inScope(original, final, files);
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pristine-')));
  try {
    for (const [key, text] of Object.entries(original)) {
      fs.mkdirSync(path.dirname(path.join(base, key)), { recursive: true });
      fs.writeFileSync(path.join(base, key), text);
    }
    const suite = await checks({ pkg: base, cli: (...args) => child(work, 'bin/semver.js', ...args) });
    const ids = Object.keys(suite);
    assert.equal(ids.length, 10);
    assert.equal(ids.filter(id => id.startsWith('legacy-')).length, 2);
    const cliMissed = await failures(suite, isCLI);
    const lib = child(work, __filename, '--library', task, work);
    // An unloadable candidate fails the library checks. A broken harness fails the baseline control.
    const missed = lib.status === 0 ? JSON.parse(lib.stdout) : ids.filter(id => !isCLI(id));
    assert.ok(missed.every(id => ids.includes(id) && !isCLI(id)));
    let test = false;
    if (final['test.cjs']) {
      fs.writeFileSync(path.join(base, 'test.cjs'), final['test.cjs']);
      const red = child(base, 'test.cjs');
      const green = child(work, 'test.cjs');
      test = red.status !== null && red.status !== 0 && green.status === 0;
    }
    return { ...row, missed: [...missed, ...cliMissed], scope, test };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function main(mode, folder) {
  if (mode === '--library') return library(folder, process.argv[4]);
  if (!['--check', '--grade'].includes(mode) || !folder) throw new Error('Use --check or --grade with run directory');
  const control = mode === '--check';
  const slots = control ? tasks.map(task => ({ task, arm: 'C', wave: 0 })) : schedule;
  for (const slot of slots) {
    const dir = path.resolve(folder, slot.wave + '-' + slot.task);
    const row = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
    for (const [key, value] of Object.entries(slot)) assert.equal(row[key], value);
    const result = await grade(row, dir);
    if (control) {
      assert.equal(result.missed.length, 8);
      assert.ok(result.missed.every(id => !id.startsWith('legacy-')));
      assert.ok(result.scope && !result.test);
    }
    console.log(JSON.stringify(result));
  }
}

if (require.main === module) main(...process.argv.slice(2));
module.exports = { inScope, child };
