'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { orders, validate } = require('./schedule.cjs');
const { validate: original } = require('../operator/report.cjs');

test('every arm starts twice in each position and each pair of waves reverses the order', () => {
  assert.deepEqual(orders, ['ABC', 'CBA', 'BCA', 'ACB', 'CAB', 'BAC']);
  for (let i = 0; i < orders.length; i += 2) assert.equal([...orders[i]].reverse().join(''), orders[i + 1]);
  for (const position of [0, 1, 2]) assert.equal(orders.map(order => order[position]).sort().join(''), 'AABBCC');
});

test('the balanced schedule rejects missing, reordered and input-mismatched rows without relaxing #112', () => {
  const file = path.resolve(__dirname, '../../../docs/benchmark/segments.jsonl');
  const prior = original(fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse));
  const rows = orders.flatMap((order, i) => [...order].map(arm =>
    ({ ...prior.find(r => r.arm === arm), wave: i + 1 })));
  assert.equal(validate(rows), rows);
  assert.throws(() => original(rows));
  assert.throws(() => validate(prior));
  assert.throws(() => validate(rows.slice(1)));
  assert.throws(() => validate([rows[1], rows[0], ...rows.slice(2)]));
  assert.throws(() => validate([...rows.slice(0, -1), { ...rows.at(-1), input: '0'.repeat(64) }]));
});
