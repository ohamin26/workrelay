'use strict'

// Apply only inside the disposable, pinned #146 lab. Never rewrite the two
// original scheduler entry points, collector, join or authority implementation.
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const baseline = require('../build.json')
const builds = JSON.parse(readFileSync('out/build.json', 'utf8'))
assert.deepEqual(builds, baseline)

function derive(source, target, changes) {
  let text = readFileSync(source, 'utf8')
  for (const [old, replacement] of changes) {
    assert.equal(text.split(old).length, 2, `Expected one occurrence of ${old} in ${source}`)
    text = text.replace(old, () => replacement)
  }
  writeFileSync(target, text)
}

derive('run.ts', 'pending-run.ts', [
  ["import { drive } from './scheduler';", `import { drive } from './pending.mjs';
import { json } from './packages/workrelay/src/storage/files.js';`],
  ['const record = read(receipt(part.id));',
    `const record = json(readPrivate(path(receipt(part.id)), 'Receipt'), 'Receipt') as Pick<Outcome, 'digest'>;`],
  ['const run:Drive = drive;', 'const run = drive;'],
  ['collect,join:combine,store}', `collect,join:combine,store,
      restore: part => saved(receipt(part.id)) ? recover(part) : undefined}`],
])

derive('build.cjs', 'build-three.cjs', [
  ["['ts','tg']", "['ts','pending','tg']"],
  ["entryPoints:['run.ts']", "entryPoints:[engine === 'pending' ? 'pending-run.ts' : 'run.ts']"],
  ["path('bench.cjs')", "path('bench-three.cjs')"],
])
derive('compile.sh', 'out/compile.sh', [['ts0 ts1 ts2', 'ts0 ts1 ts2 pending0 pending1 pending2']])

const orders = [
  ['ts', 'pending', 'tg'], ['pending', 'tg', 'ts'], ['tg', 'ts', 'pending'],
  ['tg', 'pending', 'ts'], ['pending', 'ts', 'tg'], ['ts', 'tg', 'pending'],
]
derive('bench.cjs', 'bench-three.cjs', [
  ["for (const e of ['ts','tg'])", "for (const e of ['ts','pending','tg'])"],
  ['38 maintenance + 4 gap', '57 maintenance + 6 gap'],
  ["const order=(pair+index)%2?['ts','tg']:['tg','ts'];",
    `const order=${JSON.stringify(orders)}[(pair-1+index)%6];`],
  ['main().catch', 'module.exports = { command };\nif (require.main === module) main().catch'],
])
