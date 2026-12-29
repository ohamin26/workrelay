'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')

const platforms = ['darwin', 'linux']
const engines = ['ts', 'tg']
const scenarios = [
  'clean', 'retry', 'slow', 'store-error', 'killed', 'approval',
  'old-wait', 'revoked', 'changed-head', 'remote-gap', 'verify-fail', 'new-join',
]
const pairs = 12
const measurements = ['startMs', 'recoveryMs', 'totalMs', 'peakKiB', 'recordBytes', 'engineBytes']
const counters = ['reads', 'savedRereads', 'cacheHits', 'extraInputs', 'approvals', 'checks', 'posts', 'lookups']
const comparableCounters = ['extraInputs', 'approvals', 'checks', 'posts', 'lookups', 'state']

function readRows(filepath) {
  return readFileSync(filepath, 'utf8').split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return []
    try {
      return [JSON.parse(line)]
    } catch (cause) {
      throw new Error(`${filepath}:${i + 1} has invalid JSON`, { cause })
    }
  })
}

function nonNegative(value) {
  return Number.isFinite(value) && value >= 0
}

function summarize(values) {
  assert.ok(values.length > 1 && values.every(nonNegative), 'expected at least two finite, nonnegative measurements')
  const sorted = [...values].sort((left, right) => left - right)
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const middle = Math.floor(values.length / 2)
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  const sumSquareDifferences = values.reduce((sum, value) => sum + (value - mean) ** 2, 0)
  return {
    count: values.length,
    mean,
    median,
    sampleStd: Math.sqrt(sumSquareDifferences / (values.length - 1)),
    p95: sorted[Math.ceil(values.length * 0.95) - 1],
    min: sorted[0],
    max: sorted.at(-1),
  }
}

function checkTrial(row, name) {
  const { scenario, pair, width, stats, initialState, startMs, recoveryMs, totalMs } = row
  const waiting = ['approval', 'old-wait', 'revoked', 'changed-head'].includes(scenario)
  const refused = ['revoked', 'changed-head'].includes(scenario)
  const crash = ['killed', 'remote-gap'].includes(scenario)
  const retry = ['retry', 'store-error'].includes(scenario)
  const resume = waiting || crash || retry
  const final = refused || scenario === 'verify-fail' ? 'blocked' : 'verified'
  assert.equal(width, scenario === 'old-wait' ? 2 : scenario === 'new-join' ? 7 : 3 + (pair - 1) % 5, name)
  assert.equal(stats.state, final, name)
  assert.equal(initialState, waiting ? 'wait' : crash ? 'killed' : retry ? 'retry' : final, name)
  assert.equal(row.waitCount, Number(waiting), name)
  assert.equal(row.contenders, resume ? 2 : 0, name)
  assert.equal(stats.reads, width + Number(retry) - Number(refused), name)
  assert.equal(stats.approvals, Number(waiting && !refused), name)
  assert.equal(stats.checks, Number(!refused), name)
  assert.equal(stats.posts, Number(final === 'verified'), name)
  assert.equal(stats.lookups, Number(scenario === 'remote-gap'), name)
  assert.ok(startMs > 0 && (recoveryMs > 0) === resume, name)
  assert.equal(totalMs, Math.round((startMs + recoveryMs) * 1000) / 1000, name)
  assert.ok(row.peakKiB > 0 && row.artifactBytes > 0 && row.recordBytes >= row.engineBytes, name)
  assert.ok(Number.isSafeInteger(row.afterStartEngineBytes) && row.afterStartEngineBytes >= 0, name)
  if (row.engine === 'tg') assert.ok(row.afterStartEngineBytes > 0, name)
  if (scenario === 'remote-gap') assert.equal(row.engineBytes, 0, name)
}

function groupRows(rows) {
  const grouped = new Map()
  for (const row of rows) {
    assert.ok(row && typeof row === 'object' && !Array.isArray(row), 'expected a result object')
    const name = `${row.platform}/${row.scenario}/${row.pair}/${row.engine}`
    assert.ok(platforms.includes(row.platform) && engines.includes(row.engine) && scenarios.includes(row.scenario), name)
    assert.equal(row.arch, 'arm64', name)
    assert.equal(row.node, 'v22.23.1', name)
    assert.ok(Number.isInteger(row.pair) && row.pair >= 1 && row.pair <= pairs, name)
    assert.ok(row.order === 1 || row.order === 2, name)
    for (const key of measurements) assert.ok(nonNegative(row[key]), `${name} invalid ${key}`)
    for (const key of ['artifactBytes', 'dependencies']) {
      assert.ok(Number.isSafeInteger(row[key]) && row[key] >= 0, `${name} invalid ${key}`)
    }
    assert.ok(row.stats && typeof row.stats === 'object', `${name} missing stats`)
    for (const key of counters) {
      assert.ok(Number.isSafeInteger(row.stats[key]) && row.stats[key] >= 0, `${name} invalid ${key}`)
    }
    assert.ok(typeof row.stats.state === 'string' && row.stats.state.trim(), `${name} missing final state`)
    assert.equal(row.stats.savedRereads, 0, `${name} repeated a completed read`)
    assert.equal(row.stats.extraInputs, 0, `${name} required additional user input`)
    assert.ok(row.stats.posts <= 1 && row.stats.checks <= 1, `${name} repeated a post or independent check`)
    checkTrial(row, name)
    assert.ok(!grouped.has(name), `duplicate result ${name}`)
    grouped.set(name, row)
  }
  return grouped
}

function scenarioRows(grouped, platform, scenario) {
  const records = { ts: [], tg: [] }
  let tsFirst = 0
  for (let pair = 1; pair <= pairs; pair++) {
    const key = `${platform}/${scenario}/${pair}`
    const ts = grouped.get(key + '/ts')
    const tg = grouped.get(key + '/tg')
    assert.ok(ts && tg, `missing pair ${key}`)
    assert.notEqual(ts.order, tg.order, `duplicate order in ${key}`)
    for (const field of comparableCounters) {
      assert.equal(tg.stats[field], ts.stats[field], `disagreeing ${field} in ${key}`)
    }
    if (ts.order === 1) tsFirst++
    records.ts.push(ts)
    records.tg.push(tg)
  }
  assert.equal(tsFirst, pairs / 2, `unbalanced order in ${platform}/${scenario}`)
  return records
}

function describe(rows) {
  const measures = Object.fromEntries(measurements.map(key => [key, summarize(rows.map(row => row[key]))]))
  const stats = Object.fromEntries(counters.map(key => [key, rows.reduce((sum, row) => sum + row.stats[key], 0)]))
  return {
    ...measures,
    artifactBytes: summarize(rows.map(row => row.artifactBytes)),
    dependencies: summarize(rows.map(row => row.dependencies)),
    stats,
  }
}

function analyze(rows) {
  const grouped = groupRows(rows)
  const platformResults = platforms.map(platform => {
    const allRows = { ts: [], tg: [] }
    const results = scenarios.map(scenario => {
      const records = scenarioRows(grouped, platform, scenario)
      for (const engine of engines) allRows[engine].push(...records[engine])
      const ts = describe(records.ts)
      const tg = describe(records.tg)
      const deltaMs = tg.totalMs.median - ts.totalMs.median
      const limitMs = Math.max(ts.totalMs.median * 0.10, 100)
      return { scenario, ts, tg, deltaMs, limitMs, passed: deltaMs <= limitMs }
    })
    return { platform, ts: describe(allRows.ts), tg: describe(allRows.tg), results }
  })
  return {
    trials: rows.length,
    pairsPerScenario: pairs,
    passedAllTiming: platformResults.every(result => result.results.every(cell => cell.passed)),
    platforms: platformResults,
  }
}

const platformNames = { darwin: 'macOS', linux: 'Linux' }
const number = value => value.toFixed(2)
const slash = (left, right) => `${number(left)} / ${number(right)}`
const range = values => values.min === values.max ? String(values.min) : `${values.min}–${values.max}`

function markdown(result) {
  const text = [
    '수치는 자체 TypeScript / LangGraph 순서다. 시간은 밀리초다.',
    '',
    '| 운영체제 | 시나리오 | 전체 중앙값 | 전체 p95 | 시작 중앙값 | 복구 중앙값 | 중앙값 증가 / 허용 증가 | 시간 판정 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ]
  for (const { platform, results } of result.platforms) {
    for (const cell of results) {
      const { scenario, ts, tg, deltaMs, limitMs, passed } = cell
      text.push('| ' + [
        platformNames[platform], `\`${scenario}\``,
        slash(ts.totalMs.median, tg.totalMs.median), slash(ts.totalMs.p95, tg.totalMs.p95),
        slash(ts.startMs.median, tg.startMs.median), slash(ts.recoveryMs.median, tg.recoveryMs.median),
        slash(deltaMs, limitMs), passed ? '통과' : '초과',
      ].join(' | ') + ' |')
    }
  }
  const cells = result.platforms.flatMap(platform => platform.results)
  text.push(
    '',
    `${cells.filter(cell => cell.passed).length}/${cells.length}개 운영체제·시나리오 조합이 시간 기준을 충족했다.`,
    '',
    '설치 크기와 의존성 수는 측정값의 범위다. 메모리와 저장량은 운영체제별 중앙값과 p95다. 마지막 네 열은 실행 중 발생한 횟수를 더한 값이다. 마지막 열에는 수집 함수가 다시 호출돼 기존 완료 기록을 반환한 경우만 넣었다. 두 후보가 결과를 합칠 때 공통으로 읽은 기록은 제외했다.',
    '',
    '| 운영체제 | 엔진 | 설치 크기(B) | 의존성 | 최대 RSS(KiB) | 작업 기록(B) | 엔진 기록(B) | 추가 개입 | 완료 분기 재읽기 | 읽기 | 수집 함수의 완료 기록 재조회 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  )
  for (const row of result.platforms) {
    for (const engine of engines) {
      const { artifactBytes, dependencies, peakKiB, recordBytes, engineBytes, stats } = row[engine]
      text.push('| ' + [
        platformNames[row.platform], engine === 'ts' ? '자체 TypeScript' : 'LangGraph',
        range(artifactBytes), range(dependencies), slash(peakKiB.median, peakKiB.p95),
        slash(recordBytes.median, recordBytes.p95), slash(engineBytes.median, engineBytes.p95),
        stats.extraInputs, stats.savedRereads, stats.reads, stats.cacheHits,
      ].join(' | ') + ' |')
    }
  }
  return text.join('\n')
}

function main(args) {
  const json = args[0] === '--json'
  const files = json ? args.slice(1) : args
  assert.equal(files.length, 2, 'Usage: node report.cjs [--json] darwin.jsonl linux.jsonl')
  const result = analyze(files.flatMap(readRows))
  process.stdout.write((json ? JSON.stringify(result, null, 2) : markdown(result)) + '\n')
}

if (require.main === module) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
  }
}

module.exports = { analyze, markdown, readRows, summarize }
