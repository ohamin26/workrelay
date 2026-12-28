'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const { analyze, markdown, readRows } = require('../dispatch-recovery/report.cjs')

test('dispatch recovery observations reproduce the published report', () => {
  const folder = join(__dirname, '../dispatch-recovery')
  const rows = ['darwin.jsonl', 'linux.jsonl'].flatMap(name => readRows(join(folder, name)))
  const result = analyze(rows)
  assert.equal(result.trials, 480)
  assert.equal(markdown(result) + '\n', readFileSync(join(folder, 'results.ko.md'), 'utf8'))
  for (const { before, after } of result.groups) {
    assert.deepEqual(before.counters, { completedReentries: 24, providerCalls: 72, validationCalls: 72 })
    assert.deepEqual(after.counters, { completedReentries: 0, providerCalls: 72, validationCalls: 72 })
  }
})

function fixture() {
  const rows = []
  const ids = ['profile-1', 'report', 'scope']
  const pass = ['pass', 'pass', 'pass']
  for (const platform of ['darwin', 'linux']) {
    for (const provider of ['codex', 'claude']) {
      for (const scenario of ['clean', 'turn-saved', 'turn-confirmed', 'recover', 'bad-validator']) {
        const stopped = scenario.startsWith('turn-')
        const invalid = scenario === 'bad-validator'
        const repair = scenario === 'recover'
        for (let pair = 1; pair <= 12; pair++) {
          for (const variant of ['before', 'after']) {
            const before = variant === 'before'
            const startMs = 200 + (scenario === 'clean' && !before ? 100 : 0)
            const resumeMs = stopped ? 100 + (before ? 0 : pair - 11) : invalid ? 1 : 0
            rows.push({
              platform, provider, scenario, pair, variant, arch: 'arm64', node: 'v22.23.1',
              order: before === (pair % 2 === 1) ? 1 : 2,
              startMs, resumeMs, totalMs: startMs + resumeMs,
              completedReentries: Number(stopped && before),
              providerCalls: invalid ? 0 : repair ? 3 : 1,
              validationCalls: repair ? 2 : 1,
              stages: invalid ? ['verify'] : repair ? ['work', 'recover', 'verify', 'repair', 'verify'] : ['work', 'verify'],
              checks: (invalid ? [null] : repair ? [['pass', 'fail', 'pass'], pass] : [pass]).map(results => ({ ids, results })),
              initialState: stopped ? 'killed' : invalid ? 'needs_input' : 'verified',
              finalState: invalid ? 'needs_input' : 'verified',
              reason: invalid ? 'validation_failed' : 'verified',
            })
          }
        }
      }
    }
  }
  return rows
}

test('dispatch statistics retain signed paired times and distinguish interrupted and failed validation resumes', () => {
  const samples = fixture()
  const result = analyze(samples)
  assert.equal(result.trials, 480)
  assert.equal(result.passedTimingCells, 20)
  for (const { before, after, paired, cells } of result.groups) {
    assert.equal(before.totalMs.count, 60)
    assert.equal(after.totalMs.count, 60)
    assert.equal(before.resumeMs.count, 24)
    assert.equal(paired.resumeMs.count, 24)
    assert.equal(paired.resumeMs.median, -4.5)
    assert.equal(paired.resumeMs.wins, 20)
    assert.equal(paired.resumeMs.ties, 2)
    assert.equal(paired.resumeMs.losses, 2)
    const saved = cells.find(cell => cell.scenario === 'turn-saved')
    assert.equal(saved.paired.resumeMs.sampleStd, Math.sqrt(13))
    assert.equal(saved.paired.resumeMs.p95, 1)
    const invalid = cells.find(cell => cell.scenario === 'bad-validator')
    assert.equal(invalid.paired.resumeMs.count, 12)
    assert.equal(invalid.paired.resumeMs.ties, 12)
  }
  for (const sample of samples.filter(row => row.variant === 'after' && row.scenario === 'clean')) {
    sample.startMs += 0.001
    sample.totalMs += 0.001
  }
  assert.equal(analyze(samples).passedTimingCells, 16)
})

test('dispatch evidence rejects incomplete pairs, unbalanced orders and broken safety contracts', () => {
  const rows = fixture()
  assert.throws(() => analyze(rows.slice(1)), /missing pair/)
  assert.throws(() => analyze([...rows, rows[0]]), /duplicate trial/)
  const mutate = (match, change) => analyze(rows.map(row => match(row) ? change(structuredClone(row)) : row))
  assert.throws(() => mutate(row => row.pair === 1, row => ({ ...row, order: 3 - row.order })), /unbalanced order/)
  const target = row => row.scenario === 'turn-confirmed' && row.variant === 'after' && row.pair === 1
  for (const [key, value] of Object.entries({
    completedReentries: 1, initialState: 'verified', providerCalls: 2, validationCalls: 2,
    stages: ['work', 'verify', 'verify'], checks: [{ ids: ['profile-1'], results: ['pass'] }],
  })) {
    assert.throws(() => mutate(target, row => ({ ...row, [key]: value })), assert.AssertionError)
  }
  assert.throws(() => mutate(row => row.scenario === 'bad-validator',
    row => ({ ...row, checks: [{ ids: ['profile-1', 'report', 'scope'], results: ['pass', 'pass', 'pass'] }] })),
  /invalid verification evidence/)
})
