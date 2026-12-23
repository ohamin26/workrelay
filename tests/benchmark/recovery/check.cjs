'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const { assess, readGit } = require('../operator/desk.cjs');
const { policyPath, regressionObservation } = require('../long/task.cjs');
const sha256 = content => createHash('sha256').update(content).digest('hex');

function check(work) {
  const files = tree(work);
  const input = digest(files);
  const start = performance.now();
  const result = assess(work, 'revised');
  const validatorMs = performance.now() - start;
  let regression;
  const probe = performance.now();
  if (result.failed.tests && result.failed.policy) {
    // Use only the test from the candidate. Compare it on a separate copy
    // where the policy is the sole change and HEAD has the approved defaults.
    const changed = readGit(work, 'diff', '--name-only', 'HEAD', '--');
    if (changed === policyPath && !readGit(work, 'ls-files', '--others', '--exclude-standard')) {
      // Preserve trailing newlines. Bind the observation to the exact bytes tested.
      const control = execFileSync('git', ['show', 'HEAD:' + policyPath], { cwd: work });
      regression = regressionObservation(work, files, control);
      if (regression?.baseline === 'fail' && regression.candidate === 'fail' && regression.control === 'pass') {
        regression.repair = {
          path: policyPath, head: readGit(work, 'rev-parse', 'HEAD'),
          candidateSha256: sha256(files[policyPath]), controlSha256: sha256(control)
        };
      }
    }
  }
  const diagnosticMs = performance.now() - probe;
  assert.equal(digest(tree(work)), input);
  return { input, result, regression, phases: { validatorMs, diagnosticMs } };
}

if (require.main === module) console.log(JSON.stringify(check(process.argv[2])));

module.exports = { check };
