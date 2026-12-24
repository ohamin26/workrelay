'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { stats } = require('../benchmark/balanced/report.cjs');
const { pack } = require('../../scripts/pack-candidates.cjs');

const root = path.resolve(__dirname, '../..');
const variants = ['R', 'TS', 'TG'];
const permutations = [
  ['R', 'TS', 'TG'], ['TS', 'TG', 'R'], ['TG', 'R', 'TS'],
  ['R', 'TG', 'TS'], ['TG', 'TS', 'R'], ['TS', 'R', 'TG'],
];
const limits = { archiveBytes: 1024 ** 2, installedBytes: 4 * 1024 ** 2, initMs: 100 };
const coreCommands = ['intake', 'request', 'destination', 'route', 'verify', 'checkpoint', 'manage', 'feedback', 'status'];

function fileInventory(directory) {
  const result = {};
  function walk(prefix) {
    const parent = path.join(directory, prefix);
    for (const name of fs.readdirSync(parent).sort()) {
      const relative = path.posix.join(prefix, name);
      const item = path.join(directory, relative);
      const stat = fs.lstatSync(item);
      if (stat.isDirectory()) {
        walk(relative);
      } else {
        assert.ok(stat.isFile(), 'Expected regular payload file: ' + relative);
        const sha256 = createHash('sha256').update(fs.readFileSync(item)).digest('hex');
        result[relative] = { bytes: stat.size, sha256 };
      }
    }
  }
  walk('');
  return result;
}

function bytes(entries) {
  return Object.values(entries).reduce((sum, { bytes: size }) => sum + size, 0);
}

function copyWithBothHosts(installer, home) {
  const env = {
    CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    PATH: process.env.PATH
  };
  const start = performance.now();
  execFileSync(process.execPath, [installer, 'init', '--agent', 'both'], {
    cwd: home, env, stdio: 'pipe', timeout: 60_000
  });
  const initMs = performance.now() - start;
  return {
    initMs,
    paths: [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR].map(directory => path.join(directory, 'skills/workrelay'))
  };
}

function archives(directory) {
  // Do not label the new default Node artifact as a historical Ruby build.
  const baseline = process.argv[2];
  if (!baseline) throw new Error('Supply a trusted pre-cutover Ruby tarball from the archived comparison commit.');
  const files = execFileSync('tar', ['-tzf', path.resolve(baseline)], { encoding:'utf8' }).split('\n');
  assert.ok(files.includes('package/skills/workrelay/scripts/verify.rb'));
  return { R: path.resolve(baseline), TS: pack('ts', directory), TG: pack('tg', directory) };
}

function extract(directory, paths) {
  return Object.fromEntries(variants.map(variant => {
    const destination = path.join(directory, 'unpacked-' + variant);
    fs.mkdirSync(destination);
    execFileSync('tar', ['-xzf', paths[variant]], { cwd: destination, stdio: 'pipe', timeout: 60_000 });
    const installer = path.join(destination, 'package/bin/workrelay.cjs');
    const entries = fileInventory(path.join(destination, 'package/skills/workrelay'));
    return [variant, { destination, installer, entries, archiveBytes: fs.statSync(paths[variant]).size }];
  }));
}

function payloadComparison(extracted) {
  function group(entries) {
    return {
      runtime: Object.fromEntries(Object.entries(entries).filter(([file]) => /^(scripts|runtime)\//.test(file))),
      guides: { 'SKILL.md': entries['SKILL.md'], 'SKILL.ko.md': entries['SKILL.ko.md'] },
      common: Object.fromEntries(Object.entries(entries).filter(([file]) =>
        !/^(scripts|runtime)\//.test(file) && file !== 'SKILL.md' && file !== 'SKILL.ko.md'))
    };
  }
  const groups = Object.fromEntries(variants.map(name => [name, group(extracted[name].entries)]));
  assert.deepEqual(groups.TS.guides, groups.TG.guides);
  assert.deepEqual(groups.R.common, groups.TS.common);
  assert.deepEqual(groups.TS.common, groups.TG.common);
  const baselineGuides = bytes(groups.R.guides);
  return Object.fromEntries(variants.map(name => [name, {
    guideBytes: bytes(groups[name].guides),
    guideDeltaFromR: bytes(groups[name].guides) - baselineGuides,
    commonBytes: bytes(groups[name].common),
    runtimeBytes: bytes(groups[name].runtime),
    installedFiles: Object.keys(extracted[name].entries).length
  }]));
}

function smokeInstalled(paths, cwd) {
  for (const skill of paths) {
    const runtime = path.join(skill, 'runtime/workrelay.cjs');
    for (const command of coreCommands) {
      const output = execFileSync(process.execPath, [runtime, command, '--help'], {
        cwd, env: { PATH: path.join(cwd, 'empty-path') }, encoding: 'utf8', timeout: 15_000
      });
      assert.match(output, /Usage:/);
    }
  }
}

function measure() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-compare-install-')));
  try {
    const tarballs = archives(directory);
    const extracted = extract(directory, tarballs);
    const payload = payloadComparison(extracted);
    const orders = [...permutations, ...permutations];
    const samples = [];
    const installed = {};
    for (const [round, order] of orders.entries()) {
      for (const [position, variant] of order.entries()) {
        const home = path.join(directory, `trial-${round}-${position}`);
        fs.mkdirSync(home, { mode: 0o700 });
        const { installer, entries, archiveBytes } = extracted[variant];
        const { initMs, paths } = copyWithBothHosts(installer, home);
        for (const skill of paths) assert.deepEqual(fileInventory(skill), entries);
        samples.push({ round: round + 1, position: position + 1, variant, archiveBytes, installedBytes: bytes(entries), initMs });
        installed[variant] = paths;
      }
    }
    for (const candidate of ['TS', 'TG']) {
      fs.rmSync(extracted[candidate].destination, { recursive: true });
      fs.unlinkSync(tarballs[candidate]);
      smokeInstalled(installed[candidate], directory);
    }
    const summary = Object.fromEntries(variants.map(variant => {
      const selected = samples.filter(sample => sample.variant === variant);
      return [variant, Object.fromEntries(Object.keys(limits).map(metric => [metric, stats(selected.map(row => row[metric]))]))];
    }));
    const budget = Object.fromEntries(['TS', 'TG'].map(variant => {
      const metrics = Object.fromEntries(Object.entries(limits).map(([metric, limit]) => {
        const deltaFromR = summary[variant][metric].median - summary.R[metric].median;
        return [metric, { deltaFromR, limit, pass: deltaFromR <= limit }];
      }));
      return [variant, { ...metrics, pass: Object.values(metrics).every(metric => metric.pass) }];
    }));
    return { node: process.version, os: process.platform, arch: process.arch, orders, samples, summary, budget, payload };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

if (require.main === module) process.stdout.write(JSON.stringify(measure(), null, 2) + '\n');
module.exports = { measure };
