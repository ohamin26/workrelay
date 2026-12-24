'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

function observeRemote(scenario) {
  const result = spawnSync('ruby', [path.join(__dirname, 'remote-baseline.rb'), scenario], {
    encoding: 'utf8',
    timeout: 45_000,
    env: {
      ...process.env,
      LC_ALL: 'C',
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    },
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  const observation = JSON.parse(result.stdout)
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
