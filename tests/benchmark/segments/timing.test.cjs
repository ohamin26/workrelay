'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { begin, record, summarize } = require('./timing.cjs');
const { fixture, change } = require('../operator/scenario.cjs');
const { observe, readGit } = require('../operator/desk.cjs');
const { policyPath, stalePolicy } = require('../long/task.cjs');

function enable(t) {
  const previous = process.env.WORKRELAY_BENCHMARK_SEGMENTS;
  process.env.WORKRELAY_BENCHMARK_SEGMENTS = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.WORKRELAY_BENCHMARK_SEGMENTS;
    else process.env.WORKRELAY_BENCHMARK_SEGMENTS = previous;
  });
}

test('records only the first observed restoration after the fault is injected', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-timing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  enable(t);
  const policy = path.join(dir, 'work', policyPath);
  const revised = '{"preferStable":true,"perMajor":2}\n';
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  fs.writeFileSync(policy, revised);
  const observer = begin(dir, policyPath);
  observer.sample();

  fs.writeFileSync(policy, stalePolicy);
  record(dir, 'faultInjected', { attempt: 1, kind: 'direct' });
  observer.sample();
  fs.writeFileSync(policy, '{');
  observer.sample();
  fs.writeFileSync(policy, revised);
  observer.sample();
  observer.sample();
  observer.finish();

  const report = JSON.parse(fs.readFileSync(path.join(dir, 'phases.json')));
  assert.equal(report.clock, 'monotonic-ns');
  assert.deepEqual(report.marks.map(entry => entry.phase), ['faultInjected', 'policyRestored']);
  const [fault, restoration] = report.marks;
  assert.ok(BigInt(restoration.lowerBoundNs) >= BigInt(fault.ns));
  assert.ok(BigInt(restoration.ns) >= BigInt(restoration.lowerBoundNs));
  assert.equal(summarize(report).feedbackToRestoredMs, null);
});

test('the ordinary verifier timestamps the accepted request, injection and failure without changing the verdict', t => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-phase-fixture-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  enable(t);
  const dir = path.join(base, 'trial');
  fixture(dir, 'A');
  change(dir);
  const work = path.join(dir, 'work');
  const policy = path.join(work, policyPath);
  const revised = '{"perMajor":2,"preferStable":true}\n';
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  fs.writeFileSync(policy, revised);
  readGit(work, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'add', policyPath);
  readGit(work, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Policy');
  const observer = begin(dir, policyPath);
  const failed = observe(dir, () => {
    assert.equal(fs.readFileSync(policy, 'utf8'), stalePolicy);
    return { passed: 4, total: 11, failed: { policy: 'wrong defaults' } };
  });
  assert.deepEqual([failed.run, failed.injected, failed.passed, failed.total], ['check-1', true, 4, 11]);
  fs.writeFileSync(policy, revised);
  observer.finish();
  const trace = JSON.parse(fs.readFileSync(path.join(dir, 'phases.json'))).marks;
  assert.deepEqual(trace.map(entry => entry.phase), [
    'verifyRequested', 'faultInjected', 'verifyStarted', 'verifyFinished', 'failureReady', 'policyRestored'
  ]);
  assert.equal(trace.find(entry => entry.phase === 'verifyFinished').passed, 4);
});

function mark(ms, phase, details) {
  return { ns: String(ms * 1_000_000), phase, ...details };
}

test('keeps the supervised shutdown before the final check but the plain-agent shutdown after it', () => {
  const common = [
    mark(10, 'faultInjected'),
    mark(20, 'failureReady'),
    mark(23, 'failureFeedbackSent'),
    mark(24, 'commandStarted'),
    mark(50, 'policyRestored', { lowerBoundNs: '40000000' })
  ];
  const supervised = summarize({ marks: [
    ...common, mark(55, 'turnCompleted', { status: 'completed' }), mark(60, 'providerClosed'),
    mark(62, 'verifyRequested', { attempt: 2 }), mark(64, 'verifyStarted', { attempt: 2 }),
    mark(75, 'verifyFinished', { attempt: 2, passed: 11, total: 11 }),
    mark(77, 'handoffStarted'), mark(80, 'handoffConfirmed')
  ] });
  assert.equal(supervised.failureReadyToFeedbackMs, 3);
  assert.equal(supervised.feedbackToFirstCommandMs, 1);
  assert.equal(supervised.feedbackToRestoredMs, 27);
  assert.equal(supervised.restorationObservationWindowMs, 10);
  assert.equal(supervised.restoredToNextVerifyMs, 12);
  assert.equal(supervised.restoredToTurnCompleteMs, 5);
  assert.equal(supervised.turnCompleteToProviderClosedMs, 5);
  assert.equal(supervised.providerClosedToNextVerifyMs, 2);
  assert.equal(supervised.nextVerifyToPassMs, 13);
  assert.equal(supervised.finalVerifyMs, 11);
  assert.equal(supervised.passToConfirmedMs, 5);
  assert.equal(supervised.handoffToConfirmedMs, 3);
  assert.equal(supervised.feedbackToConfirmedAndTurnCompleteMs, 57);
  const plain = summarize({ marks: [
    ...common, mark(51, 'verifyRequested', { attempt: 2 }), mark(52, 'verifyStarted', { attempt: 2 }),
    mark(61, 'verifyFinished', { attempt: 2, passed: 11, total: 11 }),
    mark(63, 'handoffStarted'), mark(72, 'handoffConfirmed'),
    mark(76, 'turnCompleted', { status: 'completed' }), mark(78, 'providerClosed')
  ] });
  assert.equal(plain.restoredToNextVerifyMs, 1);
  assert.equal(plain.providerClosedToNextVerifyMs, null);
  assert.equal(plain.feedbackToConfirmedAndTurnCompleteMs, 53);
});
