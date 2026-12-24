'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { stats } = require('../benchmark/balanced/report.cjs');
const { buildPackage, executable, installed, inventory, links, mkdir, scratch, size, unpack } = require('./install-support.cjs');

const limits = { archiveBytes: 1024 ** 2, installedBytes: 4 * 1024 ** 2, initMs: 100 };

function measure(baseline) {
  const root = scratch();
  try {
    const archive = { R: path.resolve(baseline), TS: buildPackage(path.join(root, 'artifacts')) };
    const variants = ['R', 'TS'];
    const paths = {
      R: links(path.join(root, 'legacy-bin'), { ruby: executable('ruby') }),
      TS: mkdir(path.join(root, 'empty-path')),
    };
    const packages = Object.fromEntries(variants.map(variant => [
      variant, unpack(archive[variant], path.join(root, 'package-' + variant)),
    ]));
    assert.ok(fs.statSync(path.join(packages.R, 'skills/workrelay/scripts/verify.rb')).isFile(),
      'Use a trusted historical Ruby tarball for the baseline.');
    assert.ok(fs.statSync(path.join(packages.TS, 'skills/workrelay/runtime/workrelay.cjs')).isFile());
    const archiveIdentity = Object.fromEntries(variants.map(variant => {
      const { name, version } = JSON.parse(fs.readFileSync(path.join(packages[variant], 'package.json'), 'utf8'));
      assert.equal(name, 'workrelay');
      return [variant, { version, sha256: createHash('sha256').update(fs.readFileSync(archive[variant])).digest('hex') }];
    }));
    const orders = [
      ['R', 'TS'], ['TS', 'R'], ['TS', 'R'], ['R', 'TS'], ['R', 'TS'], ['TS', 'R'],
    ];
    const samples = [];
    for (const [round, order] of orders.entries()) {
      for (const [position, variant] of order.entries()) {
        const home = mkdir(path.join(root, `trial-${round}-${position}`));
        const env = { HOME: home, PATH: paths[variant] };
        const start = performance.now();
        const installer = path.join(packages[variant], 'bin/workrelay.cjs');
        execFileSync(process.execPath, ['--no-global-search-paths', installer, 'init', '--agent', 'both'], {
          cwd: home, env, stdio: 'pipe', timeout: 30_000,
        });
        const initMs = performance.now() - start;
        const codexBytes = size(inventory(installed(home, 'codex')));
        const claudeBytes = size(inventory(installed(home, 'claude-code')));
        assert.equal(codexBytes, claudeBytes);
        samples.push({ round: round + 1, position: position + 1, variant, initMs,
          archiveBytes: fs.statSync(archive[variant]).size, installedBytes: codexBytes, codexBytes, claudeBytes });
      }
    }
    const summary = Object.fromEntries(variants.map(variant => [
      variant, Object.fromEntries(['archiveBytes', 'installedBytes', 'codexBytes', 'claudeBytes', 'initMs'].map(metric => [
        metric, stats(samples.filter(sample => sample.variant === variant).map(sample => sample[metric])),
      ])),
    ]));
    const gates = Object.fromEntries(Object.entries(limits).map(([metric, limit]) => {
      const deltaFromR = summary.TS[metric].median - summary.R[metric].median;
      return [metric, { deltaFromR, limit, pass: deltaFromR <= limit }];
    }));
    return {
      node: process.version, os: process.platform, arch: process.arch,
      command: 'init --agent both', extractionTimed: false, archives: archiveIdentity, orders, samples, summary,
      pass: Object.values(gates).every(gate => gate.pass), gates,
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length !== 3) {
    process.stderr.write('Usage: node tests/qualification/install-measure.cjs TRUSTED_HISTORICAL_RUBY_TARBALL\n');
    process.exitCode = 64;
  } else {
    try {
      const result = measure(process.argv[2]);
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (!result.pass) process.exitCode = 1;
    } catch (error) {
      process.stderr.write(`Cannot compare installation with the historical package. ${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

module.exports = { measure };
