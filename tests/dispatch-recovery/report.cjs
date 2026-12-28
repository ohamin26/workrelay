'use strict'

const assert = require('node:assert/strict')
const { readRows, summarize } = require('../parallel-recovery/report.cjs')

const platforms = ['darwin', 'linux']
const providers = ['codex', 'claude']
const variants = ['before', 'after']
const scenarios = ['clean', 'turn-saved', 'turn-confirmed', 'recover', 'bad-validator']
const phases = ['startMs', 'resumeMs', 'totalMs']
const counters = ['completedReentries', 'providerCalls', 'validationCalls']
const interrupted = new Set(['turn-saved', 'turn-confirmed'])
const ids = ['profile-1', 'report', 'scope']
const pass = ['pass', 'pass', 'pass']
const pairs = 12

function checkOutcome(row, key) {
  const wasKilled = interrupted.has(row.scenario)
  const bad = row.scenario === 'bad-validator'
  const recovered = row.scenario === 'recover'
  const stages = bad ? ['verify'] : recovered ? ['work', 'recover', 'verify', 'repair', 'verify'] : ['work', 'verify']
  const results = bad ? [null] : recovered ? [['pass', 'fail', 'pass'], pass] : [pass]
  const final = bad ? 'needs_input' : 'verified'
  assert.equal(row.initialState, wasKilled ? 'killed' : final, key + ' invalid initial state')
  assert.equal(row.finalState, final, key + ' invalid final state')
  assert.equal(row.reason, bad ? 'validation_failed' : 'verified', key + ' invalid reason')
  assert.equal(row.completedReentries, Number(wasKilled && row.variant === 'before'), key + ' invalid reentry count')
  assert.equal(row.providerCalls, stages.filter(stage => stage !== 'verify').length, key + ' invalid provider calls')
  assert.equal(row.validationCalls, results.length, key + ' invalid validation calls')
  assert.deepEqual(row.stages, stages, key + ' invalid trace stages')
  assert.deepEqual(row.checks, results.map(results => ({ ids, results })), key + ' invalid verification evidence')
}

function index(rows) {
  const trials = new Map()
  for (const row of rows) {
    assert.ok(row && platforms.includes(row.platform) && providers.includes(row.provider) &&
      scenarios.includes(row.scenario) && variants.includes(row.variant), 'unknown trial')
    const key = [row.platform, row.provider, row.scenario, row.pair, row.variant].join('/')
    assert.equal(row.arch, 'arm64', key)
    assert.equal(row.node, 'v22.23.1', key)
    assert.ok(Number.isInteger(row.pair) && row.pair >= 1 && row.pair <= pairs, key)
    assert.ok(row.order === 1 || row.order === 2, key)
    assert.ok(phases.every(phase => Number.isFinite(row[phase]) && row[phase] >= 0), key + ' invalid timing')
    const resumes = interrupted.has(row.scenario) || row.scenario === 'bad-validator'
    assert.ok(row.startMs > 0 && (row.resumeMs > 0) === resumes, key + ' invalid resume timing')
    assert.equal(row.totalMs, Math.round((row.startMs + row.resumeMs) * 1000) / 1000, key + ' invalid total timing')
    checkOutcome(row, key)
    assert.ok(!trials.has(key), 'duplicate trial ' + key)
    trials.set(key, row)
  }
  return trials
}

function matched(trials, platform, provider, scenario) {
  const samples = []
  for (let pair = 1; pair <= pairs; pair++) {
    const key = [platform, provider, scenario, pair].join('/')
    const before = trials.get(key + '/before')
    const after = trials.get(key + '/after')
    assert.ok(before && after, 'missing pair ' + key)
    assert.notEqual(before.order, after.order, 'duplicate order ' + key)
    samples.push({ before, after })
  }
  assert.equal(samples.filter(pair => pair.before.order === 1).length, pairs / 2,
    'unbalanced order ' + [platform, provider, scenario].join('/'))
  return samples
}

function summarizePhase(rows, key) {
  return rows.length ? summarize(rows.map(row => row[key])) : null
}

function summarizeDelta(samples, phase) {
  if (!samples.length) return null
  const signed = samples.map(({ before, after }) => Number((after[phase] - before[phase]).toFixed(3)))
  // Translate the signed data to reuse the #146 statistic definitions.
  const offset = Math.min(0, ...signed)
  const stats = summarize(signed.map(delta => delta - offset))
  for (const key of ['mean', 'median', 'p95', 'min', 'max']) stats[key] += offset
  const wins = signed.filter(delta => delta < 0).length
  const ties = signed.filter(delta => delta === 0).length
  return { ...stats, wins, ties, losses: signed.length - wins - ties }
}

function describe(samples, selectResume) {
  const resumed = samples.filter(({ before }) => selectResume(before))
  const result = Object.fromEntries(variants.map(variant => {
    const rows = samples.map(pair => pair[variant])
    const recoveryRows = resumed.map(pair => pair[variant])
    return [variant, {
      count: rows.length,
      startMs: summarizePhase(rows, 'startMs'),
      resumeMs: summarizePhase(recoveryRows, 'resumeMs'),
      totalMs: summarizePhase(rows, 'totalMs'),
      counters: Object.fromEntries(counters.map(key => [key, rows.reduce((sum, row) => sum + row[key], 0)])),
    }]
  }))
  const paired = Object.fromEntries(phases.map(phase => [
    phase, summarizeDelta(phase === 'resumeMs' ? resumed : samples, phase),
  ]))
  return { ...result, paired }
}

function analyze(rows) {
  const trials = index(rows)
  const groups = platforms.flatMap(platform => providers.map(provider => {
    const all = []
    const cells = scenarios.map(scenario => {
      const samples = matched(trials, platform, provider, scenario)
      all.push(...samples)
      const result = describe(samples, trial => trial.resumeMs > 0)
      const deltaMs = Number((result.after.totalMs.median - result.before.totalMs.median).toFixed(4))
      const limitMs = Math.max(result.before.totalMs.median * 0.10, 100)
      return { scenario, ...result, deltaMs, limitMs, passed: deltaMs <= limitMs }
    })
    return { platform, provider, ...describe(all, trial => interrupted.has(trial.scenario)), cells }
  }))
  const cells = groups.flatMap(group => group.cells)
  return { trials: rows.length, pairsPerScenario: pairs, passedTimingCells: cells.filter(cell => cell.passed).length, groups }
}

const osNames = { darwin: 'macOS', linux: 'Linux' }
const providerNames = { codex: 'Codex', claude: 'Claude Code' }
const ms = value => value.toFixed(2)
const row = (...values) => '| ' + values.join(' | ') + ' |'
const spread = sample => [sample.mean, sample.median, sample.sampleStd, sample.p95].map(ms).join(' / ')
const formatPair = sample => sample ? ms(sample.median) + ' (' + sample.wins + '/' + sample.count + ', 동률 ' + sample.ties + ')' : '—'

function markdown(result) {
  const lines = [
    '각 운영체제에서 CLI별로 변경 전후 60건씩 실행했다. 단위는 ms다. 복구 시간은 강제로 종료한 뒤 재개한 24건만 집계했다. 검증기 오류 후 다시 시도한 시간은 아래 시나리오별 표에서 따로 볼 수 있다.',
    '',
    '| 환경 | CLI | 버전 | 시작 평균 / 중앙값 / 표본 표준편차 / p95 | 복구 평균 / 중앙값 / 표본 표준편차 / p95 | 전체 평균 / 중앙값 / 표본 표준편차 / p95 | 완료된 작업의 실행 함수 재호출 | 테스트용 CLI 호출 | 독립 검증 호출 |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]
  for (const group of result.groups) {
    for (const variant of variants) {
      const stats = group[variant]
      lines.push(row(osNames[group.platform], providerNames[group.provider], variant === 'before' ? '변경 전' : '변경 후',
        ...phases.map(phase => spread(stats[phase])), ...counters.map(key => stats.counters[key])))
    }
  }
  lines.push(
    '',
    '같은 입력끼리 변경 후 시간에서 변경 전 시간을 뺀 뒤 중앙값을 구했다. 음수면 변경 후가 더 빠르다. 괄호 안에는 변경 후가 빨랐던 횟수와 동률 횟수를 표시했다.',
    '',
    '| 환경 | CLI | 시작 시간 차이 | 복구 시간 차이 | 전체 시간 차이 |',
    '| --- | --- | ---: | ---: | ---: |',
  )
  for (const { platform, provider, paired } of result.groups) {
    lines.push(row(osNames[platform], providerNames[provider], ...phases.map(phase => formatPair(paired[phase]))))
  }
  lines.push(
    '',
    '시간 기준은 각 시나리오에서 변경 전후의 전체 시간 중앙값을 따로 구해서 비교했다. 변경 전 중앙값의 10%와 100ms 중 큰 값까지 증가를 허용했다.',
    '',
    '| 환경 | CLI | 시나리오 | 전체 중앙값 (전 / 후) | 재개 중앙값 (전 / 후) | 같은 입력의 전체 시간 차이 | 같은 입력의 재개 시간 차이 | 전체 중앙값 차이 / 허용치 | 결과 |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  )
  for (const { platform, provider, cells } of result.groups) {
    for (const cell of cells) {
      const { scenario, before, after, paired, deltaMs, limitMs, passed } = cell
      const times = phase => before[phase] ? [before[phase].median, after[phase].median].map(ms).join(' / ') : '—'
      lines.push(row(osNames[platform], providerNames[provider], '`' + scenario + '`', times('totalMs'), times('resumeMs'),
        formatPair(paired.totalMs), formatPair(paired.resumeMs), [deltaMs, limitMs].map(ms).join(' / '), passed ? '통과' : '초과'))
    }
  }
  lines.push('', result.passedTimingCells + '/20개 조합이 시간 기준을 충족했다.')
  return lines.join('\n')
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2)
    const json = args[0] === '--json'
    const files = json ? args.slice(1) : args
    assert.equal(files.length, 2, 'Usage: node report.cjs [--json] darwin.jsonl linux.jsonl')
    const result = analyze(files.flatMap(readRows))
    process.stdout.write((json ? JSON.stringify(result, null, 2) : markdown(result)) + '\n')
  } catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
  }
}

module.exports = { analyze, markdown, readRows }
