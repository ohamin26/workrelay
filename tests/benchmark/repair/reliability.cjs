'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../efficient/reliability.cjs');

const baseline = {
  baselineRef: '0f8eef3f6f5e062591a8375d2e8c69ccfc6e8941',
  observations: path.resolve(__dirname, '../../../docs/benchmark/efficient.jsonl'),
  extraSuites: ['test-manage.rb', 'test-finish.rb']
};

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Provide the directory holding the six #89 bundles');
  console.log(JSON.stringify(run(fs.realpathSync(args[0]), baseline), null, 2));
}

module.exports = { baseline };
