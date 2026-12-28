'use strict'

const assert = require('node:assert/strict')
const { test, after } = require('node:test')
const { join } = require('node:path')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')

const root = mkdtempSync(join(tmpdir(), 'wr-dispatch-'))
after(() => rmSync(root, { recursive: true, force: true }))
const outfile = join(root, 'pending.cjs')
buildSync({
  entryPoints: [join(__dirname, '../parallel-recovery/pending/pending.mts')],
  bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile,
})
const { drive } = require(outfile)

const parts = ['source', 'test', 'test'].map((kind, i) => ({ id: 'p' + i, kind }))
const outcome = ({ id }) => ({ id, digest: 'result-' + id })

function fixture(completed) {
  const calls = []
  const ctx = {
    parts,
    approved: false,
    restore: part => completed.includes(part.id) ? outcome(part) : undefined,
    async collect(part) {
      calls.push(part.id)
      assert.ok(!completed.includes(part.id), 'reentered ' + part.id)
      return outcome(part)
    },
    join(rows) {
      assert.deepEqual(rows, parts.map(outcome))
      calls.push('join')
      return 'verified-set'
    },
  }
  return { ctx, calls }
}

test('only unfinished branches enter collection, including an entirely restored join', async () => {
  for (const ids of [[], ['p0', 'p2'], ['p0', 'p1', 'p2']]) {
    const { ctx, calls } = fixture(ids)
    assert.deepEqual(await drive(ctx), { state: 'joined', digest: 'verified-set' })
    assert.deepEqual(calls, [...parts.map(p => p.id).filter(id => !ids.includes(id)), 'join'])
  }
})

test('an unapproved branch waits and only that branch runs on approval', async () => {
  const { ctx, calls } = fixture(['p0'])
  ctx.gatedId = 'p2'
  assert.deepEqual(await drive(ctx), { state: 'wait' })
  assert.deepEqual(calls, ['p1'])
  ctx.approved = true
  ctx.restore = p => p.id === 'p2' ? undefined : outcome(p)
  await drive(ctx)
  assert.deepEqual(calls, ['p1', 'p2', 'join'])
})

test('invalid plans or receipts fail before any new collection or join', async () => {
  for (const change of [
    { parts: [parts[0], parts[0]] },
    { gatedId: 'missing' },
    { gatedId: 'p2' },
    { restore: () => outcome(parts[2]) },
    { restore: p => { if (p.id === 'p2') throw Error('damaged receipt') } },
  ]) {
    const { ctx, calls } = fixture(['p2'])
    await assert.rejects(drive({ ...ctx, ...change }))
    assert.deepEqual(calls, [])
  }
})

test('a failed read waits for the other writes and cannot trigger a join', async () => {
  const { ctx, calls } = fixture(['p1'])
  ctx.collect = async part => {
    if (part.id === 'p0') throw Error('read failed')
    await new Promise(resolve => setImmediate(resolve))
    calls.push(part.id)
    return outcome(part)
  }
  await assert.rejects(drive(ctx), /read failed/)
  assert.deepEqual(calls, ['p2'])
})

test('a misidentified fresh result cannot be accepted while waiting', async () => {
  const { ctx, calls } = fixture(['p0'])
  ctx.gatedId = 'p2'
  ctx.collect = async () => outcome(parts[0])
  await assert.rejects(drive(ctx), /Unexpected branch result/)
  assert.deepEqual(calls, [])
})
