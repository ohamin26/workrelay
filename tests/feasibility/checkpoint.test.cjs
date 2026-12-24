'use strict'

const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { existsSync, mkdtempSync, readFileSync, rmSync, statSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const test = require('node:test')

const buildDirectory = process.env.WORKRELAY_CANDIDATE_DIR || path.resolve(__dirname, '../../.candidate')
const defaultEnv = {
  ...process.env,
  WORKRELAY_PROBE_PAUSE_AT_FIRST_SAVE: '',
  WORKRELAY_PROBE_PAUSE_AFTER_DISPATCH_INTENT: '',
  LANGCHAIN_TRACING_V2: 'false',
  LANGSMITH_TRACING: 'false',
}

function run(entry, action, directory) {
  const result = spawnSync(process.execPath, [entry, action, directory], {
    env: defaultEnv, encoding: 'utf8', timeout: 15_000,
  })
  assert.ifError(result.error)
  return result
}

function state(entry, action, directory) {
  const result = run(entry, action, directory)
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout).state
}

function freshDirectory(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'workrelay-feasibility-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

function observation(directory, name) {
  const file = path.join(directory, name)
  const stat = statSync(file)
  assert.equal(stat.mode & 0o777, 0o600)
  return { inode: stat.ino, bytes: readFileSync(file, 'utf8') }
}

async function stopAt(entry, directory, flag, marker, observeBeforeKill) {
  const child = spawn(process.execPath, [entry, 'start', directory], {
    env: { ...defaultEnv, [flag]: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let failure
  let stderr = ''
  child.stdout.resume()
  child.stderr.on('data', (chunk) => { stderr += chunk })
  child.on('error', (error) => { failure = error })
  const closed = new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }))
  })
  try {
    const deadline = performance.now() + 10_000
    while (!existsSync(path.join(directory, marker)) && performance.now() < deadline) {
      assert.ifError(failure)
      assert.equal(child.exitCode, null, stderr)
      assert.equal(child.signalCode, null, stderr)
      await delay(15)
    }
    assert.ok(existsSync(path.join(directory, marker)), `Did not reach ${marker}: ${stderr}`)
    await observeBeforeKill()
    assert.equal(child.kill('SIGKILL'), true)
    assert.deepEqual(await closed, { code: null, signal: 'SIGKILL' }, stderr)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await closed
  }
}

for (const [kind, checkpoint] of [
  ['direct', 'direct-checkpoint.json'],
  ['graph', 'graph-checkpoints.json'],
]) {
  const entry = path.join(buildDirectory, kind, 'workrelay.cjs')

  test(`${kind} preserves the wait across processes and completes exactly once`, (t) => {
    const directory = freshDirectory(t)
    assert.equal(state(entry, 'start', directory), 'waiting')
    const dispatch = observation(directory, 'dispatch-receipt.json')
    observation(directory, checkpoint)
    assert.equal(existsSync(path.join(directory, 'complete-receipt.json')), false)
    assert.equal(state(entry, 'resume', directory), 'complete')
    const complete = observation(directory, 'complete-receipt.json')
    assert.equal(state(entry, 'resume', directory), 'complete')
    assert.deepEqual(observation(directory, 'dispatch-receipt.json'), dispatch)
    assert.deepEqual(observation(directory, 'complete-receipt.json'), complete)
  })

  test(`${kind} recovers after SIGKILL during its first save without repeating dispatch`, { timeout: 25_000 }, async (t) => {
    const directory = freshDirectory(t)
    let dispatch
    let intent
    await stopAt(entry, directory, 'WORKRELAY_PROBE_PAUSE_AT_FIRST_SAVE', 'first-save-entered.json', () => {
      assert.equal(existsSync(path.join(directory, checkpoint)), false)
      dispatch = observation(directory, 'dispatch-receipt.json')
      intent = observation(directory, 'dispatch-intent.json')
      assert.equal(existsSync(path.join(directory, 'complete-receipt.json')), false)
    })
    assert.equal(existsSync(path.join(directory, checkpoint)), false)
    assert.equal(state(entry, 'resume', directory), 'complete')
    assert.deepEqual(observation(directory, 'dispatch-receipt.json'), dispatch)
    assert.deepEqual(observation(directory, 'dispatch-intent.json'), intent)
    const complete = observation(directory, 'complete-receipt.json')
    assert.equal(state(entry, 'resume', directory), 'complete')
    assert.deepEqual(observation(directory, 'complete-receipt.json'), complete)
  })

  test(`${kind} stops after SIGKILL when dispatch was reserved but cannot be confirmed`, { timeout: 25_000 }, async (t) => {
    const directory = freshDirectory(t)
    let intent
    await stopAt(entry, directory, 'WORKRELAY_PROBE_PAUSE_AFTER_DISPATCH_INTENT', 'dispatch-intent-entered.json', () => {
      intent = observation(directory, 'dispatch-intent.json')
      assert.equal(existsSync(path.join(directory, 'dispatch-receipt.json')), false)
      assert.equal(existsSync(path.join(directory, checkpoint)), false)
    })
    for (const action of ['resume', 'start']) {
      const result = run(entry, action, directory)
      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
      assert.match(result.stderr, /Probe effect is unconfirmed: dispatch/)
    }
    assert.deepEqual(observation(directory, 'dispatch-intent.json'), intent)
    assert.equal(existsSync(path.join(directory, 'dispatch-receipt.json')), false)
    assert.equal(existsSync(path.join(directory, checkpoint)), false)
  })
}
