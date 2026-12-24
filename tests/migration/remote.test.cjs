'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { observeRemote, remoteEffects } = require('./remote-observation.cjs')
const { compare } = require('./contracts.cjs')

const target = 'example-org/submission'
const base = 'docs/reviewed'
const branch = 'feature/report'
const createPR = `POST repos/${target}/pulls`
const submitMerge = `PUT repos/${target}/pulls/42/merge`
const handoffRecord = 'review-report.full-review.handoff.json'
const prIdentity = 'review-report.handoff-pr.json'
const pin = 'review-report.handoff-pin.json'
const mergeAttempt = 'review-report.merge-attempt.json'
const mergeRecord = 'review-report.verified.merge.json'

function assertStep(step, { error, added = [], reads = 0, writes = [], code, output }) {
  assert.deepEqual(remoteEffects(step), {
    code, status: output?.status ?? null, added: [...added].sort(), modified: [], removed: [], reads, writes,
  }, step.label)
  assert.deepEqual(step.stdout ? JSON.parse(step.stdout) : null, output, step.label)
  if (error) assert.match(step.stderr, error, step.label)
  else assert.equal(step.stderr, '', step.label)
  for (const file of Object.values(step.added)) assert.equal(file.mode, 0o600, step.label)
}

function handoffOutput({ head, prUrl }) {
  return { status: 'handed_off', target, base, branch, verifiedHead: head, prUrl }
}

function assertHandoffRecord(step, output) {
  const receipt = step.added[handoffRecord].record
  const { schemaVersion, task, run, intakeSha256, planSha256, ...publicResult } = receipt
  assert.deepEqual(publicResult, output)
  assert.equal(schemaVersion, 1)
  assert.equal(task, 'review-report')
  assert.equal(run, 'full-review')
  assert.match(intakeSha256, /^[a-f0-9]{64}$/)
  assert.match(planSha256, /^[a-f0-9]{64}$/)
  assert.deepEqual(step.added[prIdentity].record, {
    schemaVersion, task, intakeSha256, target, base, branch, prUrl: output.prUrl,
  })
}

test('Recorded Ruby handoff defaults to read-only and writes an idempotent receipt only after matching a verified PR', () => {
  const observation = observeRemote('handoff')
  const [missing, confirmed, repeated] = observation.steps
  const output = handoffOutput(observation)
  assertStep(missing, { code: 1, output: { status: 'no_pr' }, reads: 4, error: /confirm publication authority/ })
  assertStep(confirmed, { code: 0, output, reads: 5, added: [handoffRecord, pin, prIdentity] })
  assertHandoffRecord(confirmed, output)
  assertStep(repeated, { code: 0, output, reads: 5 })
})

test('Recorded Ruby baseline shows repeated create attempts after a lost response and stale PR listing', () => {
  const observation = observeRemote('handoff-delayed-listing')
  const [first, repeated, confirmed] = observation.steps
  const failure = {
    code: 1, output: { status: 'blocked' }, reads: 9, writes: [createPR],
    error: /PR creation could not be confirmed from GitHub/,
  }
  assertStep(first, { ...failure, added: [pin] })
  assertStep(repeated, failure)
  assert.equal(observation.remotePrCount, 1)
  const output = handoffOutput(observation)
  assertStep(confirmed, { code: 0, output, reads: 5, added: [handoffRecord, prIdentity] })
  assertHandoffRecord(confirmed, output)
  // The legacy duplicate is a known gap, not an allowed candidate outcome.
  const effects = observation.steps.map(remoteEffects)
  const result = compare({ 'delayed-pr': {
    posts: effects.flatMap(step => step.writes).filter(op => op === createPR).length,
    receiptsBeforeConfirmation: effects.slice(0, 2).filter(step => step.added.includes(handoffRecord)).length,
    receipts: effects.filter(step => step.added.includes(handoffRecord)).length,
  } }, 7)
  assert.equal(result.recover.find(row => row.id === 'delayed-pr').result, 'fail')
})

for (const provider of ['codex', 'claude']) {
  test(`Recorded Ruby finish binds the verified supervisor run to ${provider}`, () => {
    const observation = observeRemote(`finish-${provider}`)
    const [missing, wrongProvider, confirmed] = observation.steps
    const failure = { code: 64, output: null, error: /Choose the verified run from the selected supervisor/ }
    assertStep(missing, { ...failure, added: ['review-report.supervisor.lock'] })
    assertStep(wrongProvider, failure)
    const output = handoffOutput(observation)
    assertStep(confirmed, { code: 0, output, reads: 5, added: [handoffRecord, pin, prIdentity] })
    assertHandoffRecord(confirmed, output)
  })
}

test('Recorded Ruby merge requires separate PR and HEAD approval and reconciles an unconfirmed PUT without resending', () => {
  const { head, prUrl, steps } = observeRemote('merge')
  const [missing, wrongPR, unconfirmed, repeated, confirmed] = steps
  const binding = { verifiedHead: head, prUrl }
  assertStep(missing, {
    code: 1, output: { ...binding, status: 'approval_required' }, reads: 6, error: /Supply a separate trusted approval/,
  })
  assertStep(wrongPR, { code: 1, output: null, error: /Separate approval must match/ })
  const output = { ...binding, status: 'unconfirmed' }
  assertStep(unconfirmed, {
    code: 1, output, reads: 19, writes: [submitMerge], added: [mergeAttempt], error: /remote merge was not confirmed/,
  })
  const attempt = unconfirmed.added[mergeAttempt].record
  assert.equal(attempt.prUrl, prUrl)
  assert.equal(attempt.verifiedHead, head)
  assert.equal(attempt.status, 'attempt_reserved')
  assert.match(attempt.baseSha, /^[a-f0-9]{40}$/)
  assert.equal(attempt.mergeMethod, 'squash')
  assertStep(repeated, { code: 1, output, reads: 6, error: /no new request was sent/ })
  const mergeSha = 'a'.repeat(40)
  assertStep(confirmed, {
    code: 0, output: { ...binding, status: 'merged', mergeSha }, reads: 2, added: [mergeRecord],
  })
  const receipt = confirmed.added[mergeRecord].record
  assert.equal(receipt.prUrl, prUrl)
  assert.equal(receipt.verifiedHead, head)
  assert.equal(receipt.status, 'merged')
  assert.equal(receipt.mergeSha, mergeSha)
})
