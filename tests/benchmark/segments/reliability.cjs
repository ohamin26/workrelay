'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../efficient/reliability.cjs');
const { baseline: recoveryBaseline } = require('../recovery/reliability.cjs');

function gradeSnapshot(work) {
  const output = execFileSync('ruby', [
    path.resolve(__dirname, '../recovery/snapshot.rb'), work, process.execPath
  ], { cwd: work, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 120_000 });
  const { result, input, isolated } = JSON.parse(output);
  assert.equal(isolated, true, 'Expected a successful OS-isolated validation');
  return { acceptance: result, input };
}

function runCurrentContract(dir, suite, networkDenied) {
  if (suite !== 'test-supervise-cli.rb') return networkDenied(dir, suite);

  // The CLI tests apply their own policy to each validator child. macOS forbids
  // applying that policy if the test process already runs inside Seatbelt.
  return execFileSync('ruby', [path.join(dir, 'tests/workrelay', suite)], {
    cwd: dir, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 120_000
  });
}

const baseline = {
  baselineRef: 'd70ea8d23bfa9ed71b88bc32cd6be9a1374f3575',
  observations: path.resolve(__dirname, '../../../docs/benchmark/recovery.jsonl'),
  extraSuites: [
    ...recoveryBaseline.extraSuites,
    'test-regression-evidence.rb',
    'test-verification-snapshot.rb'
  ],
  gradeSnapshot,
  runCurrentContract
};

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Provide the directory holding the six #104 bundles');
  const comparison = run(fs.realpathSync(args[0]), baseline);
  console.log(JSON.stringify({ ...comparison, snapshotIsolation: 'macOS Seatbelt' }, null, 2));
}

module.exports = { baseline };
