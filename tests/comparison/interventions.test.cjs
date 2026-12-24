'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const legacy = require('./proxy-121.json');
const bundles = path.resolve(__dirname, '../../.candidate/comparison');
const scenarios = [
  ['verification-recorded', 'verification'],
  ['repair-assigned', 'assignment'],
];
const providers = ['codex', 'claude'];
const automaticWindow = 2;

function fixture(t, name) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-proxy-' + name + '-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return fs.realpathSync(directory);
}

function launch(program, args, directory, executablePath) {
  const result = spawnSync(program, args, {
    cwd: directory, timeout: 20_000, encoding: 'utf8', maxBuffer: 64 * 1024,
    env: {
      HOME: directory, PATH: executablePath, LANG: 'C.UTF-8', TZ: 'UTC',
      LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false',
    },
  });
  assert.ifError(result.error);
  return result;
}

function jsonExit(result) {
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function recordedLegacy(boundary, provider) {
  const group = legacy.find(row => row.boundary === boundary);
  assert.equal(group.automatedResumeWindow, automaticWindow);
  const entry = group.rows.find(row => row.engine === 'ruby' && row.providerDouble === provider);
  const raw = entry.evidence;
  assert.equal(raw.termination, 'SIGKILL');
  assert.equal(raw.githubCalls, 0);
  assert.equal(raw.checkpointResume.length, automaticWindow);
  assert.equal(raw.verificationCount, 1);
  assert.deepEqual(raw.actions, ['verify', 'revision']);
  assert.equal(raw.verifiedAfterAutomation, false);
  assert.equal(raw.verifiedAfterProxy, false);
  assert.ok(raw.proxyResume);
  if (boundary === 'verification-recorded') {
    assert.deepEqual(raw.checkpointResume.map(check => check.exit), [64, 64]);
    assert.equal(raw.checkpointReferencesVerification, false);
    assert.equal(raw.repairCount, 0);
    assert.deepEqual(raw.feedbackReplay, []);
    assert.equal(raw.proxyResume.checkpoint.exit, 64);
    assert.equal(raw.proxyResume.feedback, null);
  } else {
    assert.deepEqual(raw.checkpointResume.map(check => check.exit), [0, 0]);
    assert.equal(raw.checkpointReferencesVerification, true);
    assert.equal(raw.repairCount, 1);
    assert.equal(raw.repairAttempt, 1);
    assert.deepEqual(raw.feedbackReplay.map(check => check.reason), ['already_assigned', 'already_assigned']);
    assert.equal(raw.proxyResume.checkpoint.exit, 0);
    assert.equal(raw.proxyResume.feedback.reason, 'already_assigned');
  }
  assert.equal(entry.unresolvedAfterAutomation, 1);
  assert.equal(entry.proxyResumeRequests, 1);
  assert.equal(entry.unresolvedAfterProxy, 1);
  return entry;
}

function measureCandidate(t, scenario, engine) {
  const directory = fixture(t, engine);
  const bundle = path.join(bundles, engine, 'workrelay.cjs');
  const args = [bundle, 'compare', directory, scenario];
  const start = launch(process.execPath, [...args, 'start', '1'], directory, '');
  assert.equal(start.signal, 'SIGKILL', start.stderr);
  assert.equal(start.status, null);
  assert.equal(start.stdout + start.stderr, '');
  const resume = () => jsonExit(launch(process.execPath, [...args, 'resume', '1'], directory, ''));
  const probes = Array.from({ length: automaticWindow }, resume);
  const completed = result => result.state === 'verified' && result.sealed === true;
  const afterAutomation = probes.at(-1);
  const proxy = completed(afterAutomation) ? null : resume();
  const afterProxy = proxy ?? afterAutomation;
  assert.ok(probes.every(completed), 'Candidate did not restore verified evidence within the automatic window');
  assert.ok(probes.every(probe => probe.verifications === 2 && probe.assigned === 1 && probe.repairs === 1));
  assert.ok(probes.every(probe => probe.prompts === 0 && probe.approvals === 0 && probe.duplicates === 0));
  return {
    engine, providerDouble: null,
    automatedResumeRequests: probes.length,
    automatedFeedbackCommands: 0,
    unresolvedAfterAutomation: Number(!completed(afterAutomation)),
    proxyResumeRequests: Number(proxy !== null), proxyFeedbackCommands: 0,
    unresolvedAfterProxy: Number(!completed(afterProxy)),
    explicitHelpRequests: probes.filter(result => result.state === 'waiting').length,
    approvalPrompts: afterProxy.prompts, reapprovals: afterProxy.approvals, humanActions: null,
    evidence: { termination: start.signal, probes, proxy },
  };
}

for (const [boundary, candidate] of scenarios) {
  test('matched proxy intervention policy at ' + boundary, t => {
    const rows = providers.map(provider => recordedLegacy(boundary, provider))
      .concat(['ts', 'tg'].map(engine => measureCandidate(t, candidate, engine)));
    t.diagnostic('workrelay-proxy-result ' + JSON.stringify({
      schemaVersion: 1, boundary, automatedResumeWindow: automaticWindow, proxyResumeLimit: 1,
      limitations: [
        'Legacy rows come from the fixed #121 checkpoint and feedback observations. TS and TG use their supervisor resume command.',
        'TS and TG use the same provider-neutral worker double. Legacy covers both selected providers.',
        'The window counts resume requests. The legacy fixture can issue separate feedback probes.',
        'The proxy requests at most one more resume per unresolved task. Human actions and time are unmeasured.',
      ],
      rows,
    }));
  });
}
