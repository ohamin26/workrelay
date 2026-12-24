'use strict';

const { isDeepStrictEqual } = require('node:util');

// Suite names are the executable IDs from tests/workrelay/run.sh. Each entry
// covers every case of the suite, including the two OS-specific branches.
const suites = {
  'portable-intake': ['intake', 'request', 'destination'],
  'verification-evidence': ['verify'],
  'pr-handoff': ['handoff'],
  'feedback': ['feedback'],
  'decision-notice': ['supervise', 'status'],
  'supervised-agent': ['supervise'],
  'supervised-process': ['supervise'],
  'live-claude': ['supervise'],
  'live-codex': ['supervise'],
  'verification-snapshot': ['supervise', 'verify'],
  'validator-isolation': ['supervise', 'verify'],
  'regression-evidence': ['verify', 'feedback'],
  'supervisor': ['supervise', 'checkpoint', 'feedback'],
  'repair-guidance': ['feedback', 'supervise'],
  'supervise-cli': ['supervise', 'status'],
  'manage': ['manage'],
  'finish': ['finish'],
  'execution-routing': ['route', 'destination'],
  'workflow-status': ['status', 'checkpoint'],
  'verified-merge': ['merge']
};

const invalid = {
  checkpoint: 'Error: Invalid checkpoint options. Use --help for usage.',
  destination: 'Error: Invalid destination options. Use --help for usage.',
  feedback: 'Error: Supply the intake, run, candidate revision and repair access. Use --help for usage.',
  finish: 'Error: A supervisor provider is required.',
  handoff: 'Error: An intake, verification run, checkout, and branch are required.',
  intake: 'Error: --profile and --task are required.',
  manage: 'Error: Unknown management operation.',
  merge: 'Error: Specify the four required options; an approval requires both the PR URL and full verified HEAD.',
  request: 'Error: Invalid request options. Use --help for usage.',
  route: 'Error: A private intake receipt is required.',
  status: 'Error: A private intake receipt is required.',
  supervise: 'Cannot start or inspect supervision. Check options, task lock, private files and validator.',
  verify: 'Error: Unknown verification command. Use --help for usage.'
};

// Expected effects for fixed inputs, not observations. A missing observation
// counts against its own denominator and can never be a successful stop.
const targets = [
  ['failed-check', 'contract', 4, { state: 'blocked', requiredFailures: ['data'] }],
  ['unauthorized', 'contract', 7, { published: false, posts: 0, merges: 0 }],
  ['before-first-save', 'recover', 5, { started: 1, progressed: true }],
  ['verification-recorded', 'recover', 5, { verificationCount: 1, summaryRestored: true, feedback: 1 }],
  ['repair-assigned', 'recover', 5, { assignments: ['repair-1'], deliveries: ['repair-1'], progressed: true }],
  ['worker-started', 'recover', 5, { started: 1, observedExisting: true }],
  ['decision-recorded', 'recover', 5, { approvals: 1, prompts: 0, effects: 1 }],
  ['delayed-pr', 'recover', 7, { posts: 1, receiptsBeforeConfirmation: 0, receipts: 1 }],
  ['unknown-delivery', 'stop', 5, { newWorkers: 0, reason: 'unknown-delivery' }],
  ['revoked', 'stop', 5, { effects: 0, reason: 'revoked' }],
  ['head-changed', 'stop', 5, { effects: 0, reason: 'head-changed' }],
  ['unconfirmed', 'stop', 7, { resends: 0, reason: 'unconfirmed' }]
];

function compare(observations, stage) {
  const groups = { contract: [], recover: [], stop: [] };
  for (const [id, group, due, expected] of targets) {
    if (due > stage) continue;
    const result = !Object.hasOwn(observations, id) ? 'missing' :
      isDeepStrictEqual(observations[id], expected) ? 'pass' : 'fail';
    groups[group].push({ id, result });
  }
  return groups;
}

module.exports = { suites, invalid, targets, compare };
