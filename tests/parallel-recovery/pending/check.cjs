'use strict'

// Run from the rebuilt lab. These fault cases never enter the timing sample.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { command } = require('./bench.cjs')
const { head, parts } = require('./data.json')

async function waiting(startEngine, finishEngine, corrupt, version = 1) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'wr-pending-')))
  const file = name => join(root, name)
  const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'))
  const write = (name, data) => fs.writeFileSync(file(name), JSON.stringify(data) + '\n', { mode: 0o600 })
  const events = () => fs.readFileSync(file('audit'), 'utf8').trim().split('\n').map(JSON.parse)
  const resume = () => command(finishEngine, 2, root, 'old-wait', 'between')
  try {
    const width = version + 1
    write('plan', { head, parts: parts.slice(0, width) })
    assert.equal((await command(startEngine, version, root, 'old-wait', 'start')).state, 'wait')
    assert.equal(read('pin').version, version === 1 ? undefined : 2)
    const initial = events()
    assert.equal((await resume()).state, 'wait')
    assert.deepEqual(events(), initial)
    const { runId } = read('pin')
    write('answer', { runId, head, waitId: read('requested').waitId, decision: 'approved' })
    if (corrupt) {
      const name = 'result-p0'
      const record = read(name)
      fs.writeFileSync(file(name), corrupt(record))
      await assert.rejects(resume(), /deepStrictEqual|duplicate keys/)
      assert.deepEqual(events().map(e => e.action), [...initial.map(e => e.action), 'approval'])
      assert.ok(!fs.existsSync(file('reserved')) && !fs.existsSync(file('remote')))
    } else {
      assert.equal((await resume()).state, 'verified')
      const count = action => events().filter(e => e.action === action).length
      assert.deepEqual(['read', 'approval', 'check', 'post'].map(count), [width, 1, 1, 1])
      assert.equal(count('hit'), finishEngine === 'ts' ? width - 1 : 0)
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main() {
  for (const version of [1, 2]) {
    await waiting('ts', 'pending', undefined, version)
    await waiting('pending', 'ts', undefined, version)
  }
  for (const key of ['runId', 'head', 'plan', 'digest', 'id', 'kind']) {
    await waiting('ts', 'pending', record => {
      const target = ['id', 'kind'].includes(key) ? record.part : record
      target[key] = 'different'
      return JSON.stringify(record)
    })
  }
  await waiting('ts', 'pending', record => '{"digest":"shadow",' + JSON.stringify(record).slice(1))
  console.log('4 cross-scheduler and 7 damaged receipt trials passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
