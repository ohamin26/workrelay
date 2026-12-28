'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const { analyze, markdown, readRows } = require('../parallel-recovery/pending/report.cjs')

const original = join(__dirname, '../parallel-recovery')
const folder = join(original, 'pending')
const files = ['darwin.jsonl', 'linux.jsonl']

test('pending branch recovery data reproduces the published report and bundle inventory', () => {
  const rows = files.flatMap(name => readRows(join(folder, name)))
  const result = analyze(rows)
  assert.equal(result.trials, 864)
  assert.equal(markdown(result) + '\n', readFileSync(join(folder, 'results.ko.md'), 'utf8'))

  const prior = JSON.parse(readFileSync(join(original, 'build.json'), 'utf8'))
  const builds = JSON.parse(readFileSync(join(folder, 'build.json'), 'utf8'))
  const buildKey = row => row.engine + '/' + row.version
  const byKey = new Map(builds.map(row => [buildKey(row), row]))
  assert.equal(builds.length, 9)
  assert.equal(byKey.size, 9)
  for (const build of prior) assert.deepEqual(byKey.get(buildKey(build)), build)
  for (const version of [0, 1, 2]) {
    const build = byKey.get('pending/' + version)
    assert.equal(build.version, version)
    assert.deepEqual(build.dependencies, [])
    assert.match(build.sha256, /^[a-f0-9]{64}$/)
    for (const size of [build.jsBytes, build.noticeBytes]) assert.ok(Number.isSafeInteger(size) && size > 0)
  }
  for (const { platform } of result.platforms) {
    const nativeSizes = new Set()
    for (const row of rows.filter(row => row.platform === platform)) {
      const build = byKey.get(row.engine + '/2')
      assert.equal(row.dependencies, build.dependencies.length)
      const native = row.artifactBytes - build.jsBytes - build.noticeBytes
      assert.ok(Number.isSafeInteger(native) && native > 0)
      nativeSizes.add(native)
    }
    assert.equal(nativeSizes.size, 1)
  }
})

function fixture() {
  const rows = files.flatMap(name => readRows(join(original, name)))
  const orders = ['123', '132', '213', '231', '312', '321']
  return rows.flatMap(row => {
    const order = orders[(row.pair - 1) % orders.length]
    if (row.engine === 'tg') {
      const modified = { ...row, order: Number(order[2]) }
      if (row.scenario !== 'clean') return [modified]
      return [{ ...modified, startMs: 300, totalMs: 300 }]
    }
    const baseline = { ...row, order: Number(order[0]) }
    const pending = { ...row, engine: 'pending', order: Number(order[1]), stats: { ...row.stats, cacheHits: 0 } }
    if (row.scenario !== 'clean') return [baseline, pending]
    const observed = 200 + row.pair - 11
    return [{ ...baseline, startMs: 200, totalMs: 200 }, { ...pending, startMs: observed, totalMs: observed }]
  })
}

test('three-arm analysis keeps signed paired statistics and excludes zero recovery durations', () => {
  const rows = fixture()
  const result = analyze(rows)
  for (const platform of result.platforms) {
    const { summaries, paired } = platform
    assert.equal(summaries.pending.all.totalMs.count, 144)
    assert.equal(summaries.pending.recovered.recoveryMs.count, 96)
    assert.equal(paired.pending.recoveryMs.count, 96)
    assert.equal(platform.reentry.recoveryMs.pending.count, 60)
    assert.equal(platform.reentry.paired.pending.recoveryMs.ties, 60)
    assert.ok(summaries.pending.recovered.recoveryMs.min > 0)
    const clean = platform.cells.find(cell => cell.scenario === 'clean')
    const delta = clean.paired.pending.totalMs
    assert.equal(delta.mean, -4.5)
    assert.equal(delta.median, -4.5)
    assert.equal(delta.sampleStd, Math.sqrt(13))
    assert.equal(delta.p95, 1)
    assert.equal(delta.wins, 10)
    assert.equal(delta.ties, 1)
    assert.equal(delta.losses, 1)
    assert.equal(clean.paired.pending.recoveryMs, null)
    assert.deepEqual(clean.timing.tg, { deltaMs: 100, limitMs: 100, passed: true })
  }
  for (const row of rows.filter(row => row.scenario === 'clean' && row.engine === 'tg')) {
    row.startMs += 0.001
    row.totalMs += 0.001
  }
  for (const { cells } of analyze(rows).platforms) {
    assert.equal(cells.find(cell => cell.scenario === 'clean').timing.tg.passed, false)
  }
})

test('three-arm analysis rejects missing trials, broken ordering and contradictory evidence', () => {
  const rows = fixture()
  assert.throws(() => analyze(rows.slice(1)), /missing triple/)
  assert.throws(() => analyze([...rows, rows[0]]), /duplicate result/)
  const changed = (match, update) => analyze(rows.map(row => match(row) ? update(structuredClone(row)) : row))
  assert.throws(() => changed(row => row.engine === 'pending' && row.pair === 1, row => ({ ...row, order: 1 })),
    /invalid execution order/)
  assert.throws(() => changed(row => row.pair === 1, row => ({ ...row, order: (row.order % 3) + 1 })),
    /unbalanced execution order/)
  const pending = row => row.engine === 'pending' && row.scenario === 'retry' && row.pair === 1
  for (const key of ['cacheHits', 'posts', 'savedRereads', 'extraInputs']) {
    assert.throws(() => changed(pending, row => { row.stats[key]++; return row }), assert.AssertionError)
  }
  for (const [field, value] of Object.entries({
    initialState: 'verified', contenders: 0, recoveryMs: 0, totalMs: 0, engineBytes: 1,
  })) {
    assert.throws(() => changed(pending, row => ({ ...row, [field]: value })), assert.AssertionError)
  }
})
