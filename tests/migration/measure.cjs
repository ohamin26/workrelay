'use strict';

// Offline calibration only. The archived model data is never a stand-in for a new trial.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report, stats } = require('../benchmark/balanced/report.cjs');
const root = path.resolve(__dirname, '../..');

function size(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const file = path.join(dir, entry.name);
    assert.ok(entry.isDirectory() || entry.isFile(), entry.name);
    return sum + (entry.isDirectory() ? size(file) : fs.statSync(file).size);
  }, 0);
}

function measure() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-install-'));
  try {
    const home = fs.realpathSync(tmp);
    const env = { HOME: home, PATH: process.env.PATH, npm_config_cache: path.join(home, 'cache') };
    const run = (cmd, args) => execFileSync(cmd, args, { cwd: home, env, stdio: 'pipe', timeout: 60000 });
    run(process.execPath, [path.join(root, 'scripts/pack-workrelay.cjs'), '--out-dir', home]);
    const packages = fs.readdirSync(home).filter(name => name.endsWith('.tgz'));
    assert.equal(packages.length, 1);
    run('tar', ['-xzf', packages[0]]);
    const start = performance.now();
    run(process.execPath, ['package/bin/workrelay.cjs', 'init', '--agent', 'both']);
    const initMs = performance.now() - start;
    const installedBytes = size(path.join(home, '.codex/skills/workrelay'));
    assert.equal(installedBytes, size(path.join(home, '.claude/skills/workrelay')));
    return { archiveBytes: fs.statSync(path.join(home, packages[0])).size, installedBytes, initMs };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function previousTrials() {
  const dir = path.join(root, 'docs/benchmark');
  const observations = fs.readFileSync(path.join(dir, 'balanced.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const timeline = JSON.parse(fs.readFileSync(path.join(dir, 'balanced-timeline.json'), 'utf8'));
  const { metrics } = report(observations, timeline).byArm.C;
  return Object.fromEntries(['machineMs', 'observedTotalTokens', 'observedEstimatedUsd'].map(key => {
    assert.equal(metrics[key].n, 6, key);
    return [key, metrics[key]];
  }));
}

if (require.main === module) {
  const samples = Array.from({ length: 6 }, measure);
  console.log(JSON.stringify({
    node: process.version, os: process.platform, arch: process.arch, samples,
    initMs: stats(samples.map(s => s.initMs)), previousCodex114: previousTrials()
  }, null, 2));
}
