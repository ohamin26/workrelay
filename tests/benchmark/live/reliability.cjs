'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../efficient/reliability.cjs');

const baseline = {
  baselineRef: '6614c8eae483cc6041d1a5ef525c91ff0a3e2ceb',
  observations: path.resolve(__dirname, '../../../docs/benchmark/repair.jsonl'),
  extraSuites: [
    'test-manage.rb',
    'test-finish.rb',
    'test-repair-guidance.rb',
    'test-supervise-cli.rb'
  ]
};

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Provide the directory holding the six #94 bundles');
  console.log(JSON.stringify(run(fs.realpathSync(args[0]), baseline), null, 2));
}

module.exports = { baseline };
