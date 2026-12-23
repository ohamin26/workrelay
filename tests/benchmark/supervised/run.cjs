'use strict';

const path = require('node:path');
const assert = require('node:assert/strict');
const { main } = require('../operator/run.cjs');
const { supervise } = require('./supervise.cjs');

assert.ok(process.argv[2] === '--live' && process.argv.length === 5, 'Use --live OUTPUT_DIRECTORY WAVE');
main(path.resolve(process.argv[3]), Number(process.argv[4]), { supervise });
