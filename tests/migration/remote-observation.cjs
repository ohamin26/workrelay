'use strict'

const assert = require('node:assert/strict')
// Recorded from the pinned historical runner with its local GitHub fixture.
const { remote } = require('./baseline-6e75e1d.json')

function observeRemote(scenario) {
  assert.ok(Object.hasOwn(remote, scenario), `Unknown historical scenario: ${scenario}`)
  const observation = structuredClone(remote[scenario])
  assert.match(observation.head, /^[a-f0-9]{40}$/)
  assert.equal(observation.prUrl, 'https://github.com/example-org/submission/pull/42')
  return observation
}

function remoteEffects(step) {
  // gh uses POST to send the body for a read-only GraphQL query. The mock
  // verifies these operations are all queries and labels them with graphql.
  const writes = step.requests.filter(request => !/^(?:GET |READ |POST graphql$)/.test(request))
  return {
    code: step.code,
    status: step.stdout ? JSON.parse(step.stdout).status : null,
    added: Object.keys(step.added).sort(),
    modified: step.modified,
    removed: step.removed,
    reads: step.requests.length - writes.length,
    writes,
  }
}

module.exports = { observeRemote, remoteEffects }
