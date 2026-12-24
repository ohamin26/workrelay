'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { stats } = require('../benchmark/balanced/report.cjs');
const { buildPackages, executable, installed, inventory, links, mkdir, scratch, size, unpack } = require('./install-support.cjs');

const limits = { archiveBytes: 1024 ** 2, installedBytes: 4 * 1024 ** 2, initMs: 100 };

function measure() {
  const root = scratch();
  try {
    const archive = buildPackages(root);
    const variants = ['R', 'TS'];
    const paths = {
      R: links(path.join(root, 'legacy-bin'), { ruby: executable('ruby') }),
      TS: mkdir(path.join(root, 'empty-path')),
    };
    const installers = Object.fromEntries(variants.map(variant => [
      variant, path.join(unpack(archive[variant], path.join(root, 'package-' + variant)), 'bin/workrelay.cjs'),
    ]));
    const orders = [
      ['R', 'TS'], ['TS', 'R'], ['TS', 'R'], ['R', 'TS'], ['R', 'TS'], ['TS', 'R'],
    ];
    const samples = [];
    for (const [round, order] of orders.entries()) {
      for (const [position, variant] of order.entries()) {
        const home = mkdir(path.join(root, `trial-${round}-${position}`));
        const env = { HOME: home, PATH: paths[variant] };
        const start = performance.now();
        execFileSync(process.execPath, ['--no-global-search-paths', installers[variant], 'init', '--agent', 'both'], {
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
      command: 'init --agent both', extractionTimed: false, orders, samples, summary,
      pass: Object.values(gates).every(gate => gate.pass), gates,
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const result = measure();
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (!result.pass) process.exitCode = 1;
}

module.exports = { measure };
