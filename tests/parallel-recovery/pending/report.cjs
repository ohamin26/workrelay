'use strict'

const assert = require('node:assert/strict')
const { analyze: analyzePhase6, readRows, summarize } = require('../report.cjs')

const engines = ['ts', 'pending', 'tg']
const candidates = engines.slice(1)
const orders = ['123', '132', '213', '231', '312', '321']
const phases = ['startMs', 'recoveryMs', 'totalMs']
const counters = ['reads', 'savedRereads', 'cacheHits', 'extraInputs', 'approvals', 'checks', 'posts', 'lookups']
const resources = ['peakKiB', 'recordBytes', 'engineBytes', 'artifactBytes', 'dependencies']
const reused = new Set(['retry', 'store-error', 'killed', 'approval', 'old-wait'])

function byEngine(names, fn) {
  return Object.fromEntries(names.map(name => [name, fn(name)]))
}

function validate(rows) {
  const groups = new Map()
  for (const row of rows) {
    assert.ok(row && engines.includes(row.engine), 'invalid trial engine')
    const key = [row.platform, row.scenario, row.pair].join('/')
    if (!groups.has(key)) groups.set(key, {})
    const group = groups.get(key)
    assert.ok(!group[row.engine], 'duplicate result ' + key + '/' + row.engine)
    group[row.engine] = row
  }

  const frequency = new Map()
  for (const [key, group] of groups) {
    const { ts, pending, tg } = group
    assert.ok(ts && pending && tg, 'missing triple ' + key)
    const order = engines.map(engine => group[engine].order).join('')
    assert.ok(engines.every(engine => Number.isInteger(group[engine].order)) && orders.includes(order),
      'invalid execution order ' + key)
    const cell = ts.platform + '/' + ts.scenario
    if (!frequency.has(cell)) frequency.set(cell, new Map())
    const tally = frequency.get(cell)
    tally.set(order, (tally.get(order) ?? 0) + 1)
  }
  for (const [cell, tally] of frequency) {
    assert.ok(orders.every(order => tally.get(order) === 2), 'unbalanced execution order ' + cell)
  }

  const triples = [...groups.keys()].sort().map(key => groups.get(key))
  // Both TypeScript implementations share #146's safety, scenario and measurement contracts.
  const project = arm => triples.flatMap(group => {
    const ts = { ...group[arm], engine: 'ts', order: group[arm].order < group.tg.order ? 1 : 2 }
    const tg = { ...group.tg, order: ts.order === 1 ? 2 : 1 }
    return [ts, tg]
  })
  const baseline = analyzePhase6(project('ts'))
  analyzePhase6(project('pending'))

  for (const [key, group] of groups) {
    for (const engine of engines) {
      const trial = group[engine]
      for (const field of resources) {
        assert.ok(Number.isSafeInteger(trial[field]), key + '/' + engine + ' invalid ' + field)
      }
      const expected = engine === 'ts' && reused.has(trial.scenario) ? trial.width - 1 : 0
      assert.equal(trial.stats.cacheHits, expected, key + '/' + engine + ' invalid cacheHits')
      if (engine !== 'tg') {
        for (const field of ['engineBytes', 'afterStartEngineBytes', 'dependencies']) {
          assert.equal(trial[field], 0, key + '/' + engine + ' invalid ' + field)
        }
      }
    }
  }

  return { triples, baseline }
}

function statistics(rows, fields) {
  return Object.fromEntries(fields.map(key => [key, summarize(rows.map(row => row[key]))]))
}

function describe(rows) {
  const recovered = rows.filter(row => row.recoveryMs > 0)
  return {
    all: { count: rows.length, ...statistics(rows, ['startMs', 'totalMs']) },
    recovered: recovered.length ? { count: recovered.length, ...statistics(recovered, phases) } : null,
    ...statistics(rows, resources),
    safety: Object.fromEntries(counters.map(key => [key, rows.reduce((sum, row) => sum + row.stats[key], 0)])),
  }
}

function pairDelta(groups, candidate, phase) {
  const measured = phase === 'recoveryMs' ? groups.filter(group => group.ts.recoveryMs > 0) : groups
  if (!measured.length) return null
  const differences = measured.map(group => Math.round((group[candidate][phase] - group.ts[phase]) * 1000) / 1000)
  // Translate signed data for #146's nonnegative summarizer. Spread and order stay the same.
  const offset = Math.min(0, ...differences)
  const result = summarize(differences.map(value => value - offset))
  for (const key of ['mean', 'median', 'p95', 'min', 'max']) result[key] += offset
  const wins = differences.filter(value => value < 0).length
  const ties = differences.filter(value => value === 0).length
  return { ...result, wins, ties, losses: differences.length - wins - ties }
}

function comparisons(groups) {
  return byEngine(candidates, engine => Object.fromEntries(phases.map(phase => [phase, pairDelta(groups, engine, phase)])))
}

function analyze(rows) {
  const { triples, baseline } = validate(rows)
  const platforms = baseline.platforms.map(({ platform, results }) => {
    const trials = triples.filter(group => group.ts.platform === platform)
    const summaries = byEngine(engines, engine => describe(trials.map(group => group[engine])))
    assert.ok(Object.values(summaries).every(run => run.all.count === 144 && run.recovered?.count === 96),
      'unexpected sample counts for ' + platform)

    const cells = results.map(({ scenario, limitMs }) => {
      const matched = trials.filter(group => group.ts.scenario === scenario)
      const arms = byEngine(engines, engine => describe(matched.map(group => group[engine])))
      const timing = byEngine(candidates, engine => {
        const deltaMs = Number((arms[engine].all.totalMs.median - arms.ts.all.totalMs.median).toFixed(4))
        return { deltaMs, limitMs, passed: deltaMs <= limitMs }
      })
      return { scenario, arms, paired: comparisons(matched), timing }
    })
    const affected = trials.filter(group => reused.has(group.ts.scenario))
    const reentry = {
      recoveryMs: byEngine(engines, engine => summarize(affected.map(group => group[engine].recoveryMs))),
      paired: comparisons(affected),
    }
    return { platform, summaries, paired: comparisons(trials), reentry, cells }
  })
  const cells = platforms.flatMap(platform => platform.cells)
  const passedTimingCells = byEngine(candidates, engine => cells.filter(cell => cell.timing[engine].passed).length)
  const passedAllTiming = byEngine(candidates, engine => passedTimingCells[engine] === cells.length)
  return { trials: rows.length, pairsPerScenario: 12, passedTimingCells, passedAllTiming, platforms }
}

const os = { darwin: 'macOS', linux: 'Linux' }
const names = { ts: '기존 TypeScript', pending: '개선한 TypeScript', tg: 'LangGraph' }
const time = value => value.toFixed(2)
const signed = value => (value > 0 ? '+' : '') + time(value)
const row = (...values) => '| ' + values.join(' | ') + ' |'
const range = measure => measure.min === measure.max ? measure.min : measure.min + '–' + measure.max
const percentiles = measure => [measure.median, measure.p95].map(time).join(' / ')
const spread = measure => [measure.mean, measure.median, measure.sampleStd, measure.p95].map(time).join(' / ')
const pairedTime = measure => signed(measure.median) + ' (' + measure.wins + '/' + measure.count + ', 동률 ' + measure.ties + ')'

function markdown(result) {
  const lines = [
    '단위는 ms다. 운영체제와 방식의 조합마다 시작 시간과 전체 시간은 144건, 복구 시간은 재개를 시도한 96건으로 계산했다.',
    '',
    '| 운영체제 | 엔진 | 시작 평균 / 중앙값 / 표본 표준편차 / p95 | 복구 평균 / 중앙값 / 표본 표준편차 / p95 | 전체 평균 / 중앙값 / 표본 표준편차 / p95 |',
    '| --- | --- | ---: | ---: | ---: |',
  ]
  for (const { platform, summaries } of result.platforms) {
    for (const engine of engines) {
      const { all, recovered } = summaries[engine]
      lines.push(row(os[platform], names[engine], spread(all.startMs), spread(recovered.recoveryMs), spread(all.totalMs)))
    }
  }
  lines.push(
    '',
    '같은 입력으로 실행한 결과끼리 비교했다. 각 실행 시간에서 기존 TypeScript의 실행 시간을 뺀 다음 중앙값을 구했다. 음수면 기존보다 빨랐다는 뜻이다. 괄호 안에는 더 빨랐던 횟수와 동률 횟수를 표시했다.',
    '',
    '| 운영체제 | 후보 | 시작 차이 (승/전체, 동률) | 복구 차이 (승/전체, 동률) | 전체 차이 (승/전체, 동률) |',
    '| --- | --- | ---: | ---: | ---: |',
  )
  for (const { platform, paired } of result.platforms) {
    for (const engine of candidates) lines.push(row(os[platform], names[engine], ...phases.map(phase => pairedTime(paired[engine][phase]))))
  }
  lines.push(
    '',
    '기존 방식에서 이미 끝난 분기의 수집 함수를 다시 호출한 5개 시나리오를 따로 살펴봤다. 아래 60건은 위의 96건에 포함되며, 참고용으로만 집계했다.',
    '',
    '| 운영체제 | 복구 중앙값 (기존 / 개선안 / LangGraph) | 개선안 복구 차이 (승/전체, 동률) | LangGraph 복구 차이 (승/전체, 동률) |',
    '| --- | ---: | ---: | ---: |',
  )
  for (const { platform, reentry } of result.platforms) {
    lines.push(row(os[platform], engines.map(e => time(reentry.recoveryMs[e].median)).join(' / '),
      ...candidates.map(e => pairedTime(reentry.paired[e].recoveryMs))))
  }
  lines.push(
    '',
    '아래 표는 시나리오별로 각 방식의 전체 시간 중앙값을 먼저 구한 뒤 차이를 계산한 결과다. 기존 TypeScript 중앙값의 10%와 100ms 중 큰 값까지 증가를 허용했다.',
    '',
    '| 운영체제 | 시나리오 | 전체 중앙값 (기존 / 개선안 / LangGraph) | 개선안 차이 / 쌍별 중앙값 (승/전체, 동률) | LangGraph 차이 / 쌍별 중앙값 (승/전체, 동률) | 허용 증가 | 판정 (개선안 / LangGraph) |',
    '| --- | --- | ---: | ---: | ---: | ---: | --- |',
  )
  for (const { platform, cells } of result.platforms) {
    for (const { scenario, arms, paired, timing } of cells) {
      lines.push(row(os[platform], '\`' + scenario + '\`', engines.map(e => time(arms[e].all.totalMs.median)).join(' / '),
        ...candidates.map(e => signed(timing[e].deltaMs) + ' / ' + pairedTime(paired[e].totalMs)),
        time(timing.pending.limitMs), candidates.map(e => timing[e].passed ? '통과' : '초과').join(' / ')))
    }
  }
  lines.push(
    '',
    '24개 조합 중 개선안은 ' + result.passedTimingCells.pending + '개, LangGraph는 ' + result.passedTimingCells.tg + '개에서 시간 기준을 통과했다.',
    '',
    '최대 RSS와 저장량은 중앙값과 p95다. 설치 크기와 의존성 수는 측정값의 범위다.',
    '',
    '| 운영체제 | 엔진 | 설치 크기(B) | 의존성 | 최대 RSS(KiB) | 작업 기록(B) | 엔진 기록(B) |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
  )
  for (const { platform, summaries } of result.platforms) {
    for (const engine of engines) {
      const { artifactBytes, dependencies, peakKiB, recordBytes, engineBytes } = summaries[engine]
      lines.push(row(os[platform], names[engine], range(artifactBytes), range(dependencies),
        ...[peakKiB, recordBytes, engineBytes].map(percentiles)))
    }
  }
  lines.push(
    '',
    '방식별로 144건을 집계했다. 원본 파일을 다시 읽은 횟수와 이미 끝난 분기의 수집 함수를 다시 호출한 횟수는 구분했다.',
    '',
    '| 운영체제 | 엔진 | 파일 읽기 | 완료된 파일 다시 읽기 | 완료된 분기 재호출 | 추가 개입 | 승인 | 독립 검사 | 모의 게시 | 게시 여부 조회 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  )
  for (const { platform, summaries } of result.platforms) {
    for (const engine of engines) {
      lines.push(row(os[platform], names[engine], ...counters.map(key => summaries[engine].safety[key])))
    }
  }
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
