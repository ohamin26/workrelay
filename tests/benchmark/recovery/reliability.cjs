'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../efficient/reliability.cjs');

function gradeSnapshot(work) {
  const output = execFileSync(process.execPath, [
    require.resolve('../../qualification/snapshot.cjs'), work, process.execPath
  ], { cwd: work, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 120_000 });
  const { result, input, isolated } = JSON.parse(output);
  assert.equal(isolated, true, 'Expected OS-isolated verification');
  return { acceptance: result, input };
}

const baseline = {
  baselineRef: '451e2e8e168f6d88e23911469a65f54aaf72a636',
  observations: path.resolve(__dirname, '../../../docs/benchmark/live.jsonl'),
  extraSuites: [
    'test-manage.rb',
    'test-finish.rb',
    'test-repair-guidance.rb',
    'test-supervise-cli.rb',
    'test-live-codex.rb',
    'test-live-claude.rb',
    'test-supervised-process.rb'
  ],
  gradeSnapshot
};

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Provide the directory holding the six #98 bundles');
  console.log(JSON.stringify(run(fs.realpathSync(args[0]), baseline), null, 2));
}

module.exports = { baseline, gradeSnapshot };
