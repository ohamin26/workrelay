'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const { analyze, markdown, readRows, summarize } = require('../parallel-recovery/report.cjs')

const folder = join(__dirname, '../parallel-recovery')
const rows = ['darwin', 'linux'].flatMap(name => readRows(join(folder, name + '.jsonl')))

test('phase 6 paired observations reproduce safety, resource and timing results', () => {
  const result = analyze(rows)
  assert.equal(result.trials, 576)
  assert.equal(markdown(result) + '\n', readFileSync(join(folder, 'results.ko.md'), 'utf8'))
  const builds = JSON.parse(readFileSync(join(folder, 'build.json'), 'utf8'))
  for (const platform of result.platforms) {
    const data = rows.filter(row => row.platform === platform.platform)
    const nativeSizes = new Set()
    for (const row of data) {
      const bundle = builds.find(b => b.engine === row.engine && b.version === 2)
      assert.equal(bundle.dependencies.length, row.dependencies)
      const native = row.artifactBytes - bundle.jsBytes - bundle.noticeBytes
      assert.ok(native > 0)
      nativeSizes.add(native)
    }
    assert.equal(nativeSizes.size, 1)
  }
})

test('phase 6 rejects missing, duplicate, unbalanced and unsafe observation sets', () => {
  assert.throws(() => analyze(rows.slice(1)), /missing pair/)
  assert.throws(() => analyze([...rows, rows[0]]), /duplicate result/)
  const broken = structuredClone(rows)
  for (const row of broken) row.order = row.engine === 'ts' ? 1 : 2
  assert.throws(() => analyze(broken), /unbalanced order/)
  for (const [scenario, property, value] of [
    ['clean', 'checks', 0], ['revoked', 'posts', 1], ['verify-fail', 'posts', 1],
    ['remote-gap', 'lookups', 0], ['retry', 'savedRereads', 1], ['old-wait', 'extraInputs', 1],
  ]) {
    const modified = structuredClone(rows)
    for (const row of modified.filter(row => row.scenario === scenario)) row.stats[property] = value
    assert.throws(() => analyze(modified), assert.AssertionError)
  }
})

test('phase 6 statistics use sample SD, even medians and nearest-rank p95', () => {
  const stats = summarize(Array.from({ length: 12 }, (_, i) => 12 - i))
  assert.equal(stats.median, 6.5)
  assert.equal(stats.mean, 6.5)
  assert.equal(stats.p95, 12)
  assert.equal(stats.sampleStd, Math.sqrt(13))
})
