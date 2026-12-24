'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { main } = require('../operator/run.cjs');
const { isolatedTrial } = require('../efficient/run.cjs');
const { orders } = require('./schedule.cjs');

if (require.main === module) {
  assert.ok(process.argv.length === 6 && process.argv[2] === '--live' && process.argv[5] === '--live-verification',
    'Use --live OUTPUT_DIRECTORY WAVE --live-verification');
  const wave = Number(process.argv[4]);
  process.env.WORKRELAY_BENCHMARK_SEGMENTS = '1';
  console.log('Start in order:', orders[wave - 1]);
  main(path.resolve(process.argv[3]), wave, { orders, createTrial: isolatedTrial });
}
