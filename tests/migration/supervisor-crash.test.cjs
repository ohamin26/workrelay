'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const fixture = path.join(__dirname, 'supervisor-crash.rb');

const rejectedResume = {
  exit: 64,
  stdout: '',
  stderr: 'Error: Identify the latest verification run before resuming.\n',
};
const recoveredCheckpoint = {
  exit: 0,
  stdout: '{"status":"recovered","publicationAuthority":"not_granted"}\n',
  stderr: '',
};
const existingAssignment = {
  action: 'stop',
  reason: 'already_assigned',
  nextAction: 'Inspect the existing repair with its owner; do not dispatch it again.',
};

// Recovery improvement cases for stage 5. Both must keep the original run
// and any existing repair slot. A repair may be delivered once only after
// its attempt is recorded and evidence identifies it as never delivered.
const cases = [
  {
    boundary: 'verification-recorded',
    recoveryTarget: 'restore summary and continue to feedback with the recorded run',
    legacy: {
      checkpointReferencesVerification: false,
      repairCount: 0,
      repairAttempt: null,
      checkpointResume: [rejectedResume, rejectedResume],
      feedbackReplay: [],
    },
  },
  {
    boundary: 'repair-assigned',
    recoveryTarget: 'reuse the existing repair slot and deliver it once',
    legacy: {
      checkpointReferencesVerification: true,
      repairCount: 1,
      repairAttempt: 1,
      checkpointResume: [recoveredCheckpoint, recoveredCheckpoint],
      feedbackReplay: [existingAssignment, existingAssignment],
    },
  },
];

for (const provider of ['codex', 'claude']) {
  for (const { boundary, legacy, recoveryTarget } of cases) {
    test(`Ruby ${provider} supervisor baseline at ${boundary}`, (context) => {
      const { error, status, signal, stdout, stderr } = spawnSync('ruby', [fixture, boundary, provider], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      assert.ifError(error);
      assert.equal(signal, null);
      assert.equal(status, 0, stderr || stdout);
      assert.equal(stderr, '');
      assert.deepEqual(JSON.parse(stdout), {
        termination: 'SIGKILL',
        actions: ['verify', 'revision'],
        verificationCount: 1,
        verification: 'blocked',
        requiredFailures: ['data'],
        githubCalls: 0,
        ...legacy,
      });
      context.diagnostic(`Pending stage 5 recovery: ${recoveryTarget}.`);
    });
  }
}
