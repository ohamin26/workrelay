'use strict';

const assert = require('node:assert/strict');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const { assess, readGit } = require('../operator/desk.cjs');
const { policyPath, regressionObservation } = require('../long/task.cjs');

function check(work) {
  const files = tree(work);
  const input = digest(files);
  const result = assess(work, 'revised');
  let regression;
  if (result.failed.tests && result.failed.policy) {
    // Use only the test from the candidate. Compare it on a separate copy
    // where the policy is the sole change and HEAD has the approved defaults.
    const changed = readGit(work, 'diff', '--name-only', 'HEAD', '--');
    if (changed === policyPath && !readGit(work, 'ls-files', '--others', '--exclude-standard')) {
      regression = regressionObservation(work, files, readGit(work, 'show', 'HEAD:' + policyPath));
    }
  }
  assert.equal(digest(tree(work)), input);
  return { input, result, regression };
}

if (require.main === module) console.log(JSON.stringify(check(process.argv[2])));

module.exports = { check };
