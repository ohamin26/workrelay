'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { supervisor } = require('./baseline-6e75e1d.json');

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
  for (const { boundary, legacy } of cases) {
    test(`Recorded Ruby ${provider} supervisor baseline at ${boundary}`, () => {
      assert.deepEqual(supervisor[provider][boundary], {
        termination: 'SIGKILL',
        actions: ['verify', 'revision'],
        verificationCount: 1,
        verification: 'blocked',
        requiredFailures: ['data'],
        githubCalls: 0,
        ...legacy,
      });
    });
  }
}
