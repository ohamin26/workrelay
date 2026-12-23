'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { now } = require('../repair/timing.cjs');

const pollTargetMs = 20;
const marks = dir => path.join(dir, '.segment-marks.jsonl');
const fault = dir => path.join(dir, '.segment-fault-ns');
const openFlags = fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

function record(dir, phase, details = {}, at = now()) {
  let fd;
  try {
    fd = fs.openSync(marks(dir), openFlags | fs.constants.O_WRONLY | fs.constants.O_APPEND);
    fs.writeSync(fd, JSON.stringify({ phase, ns: at.toString(), ...details }) + '\n');
    if (phase === 'faultInjected') fs.writeFileSync(fault(dir), at.toString(), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    // Missing or inaccessible telemetry does not enter the participant's output.
    if (!error.code) throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function trace(dir) {
  const text = fs.readFileSync(marks(dir), 'utf8').trim();
  const entries = text ? text.split('\n').map(line => JSON.parse(line)) : [];
  return entries.sort((a, b) => (BigInt(a.ns) > BigInt(b.ns)) - (BigInt(a.ns) < BigInt(b.ns)));
}

function watchPolicy(dir, policyPath, { every = pollTargetMs } = {}) {
  const file = path.join(dir, 'work', policyPath);
  let injected;
  let lowerBound;
  let observed = false;
  function sample() {
    if (observed) return;
    if (injected === undefined) {
      if (!fs.existsSync(fault(dir))) return;
      const stamp = fs.readFileSync(fault(dir), 'utf8');
      if (!/^\d+$/.test(stamp)) return;
      injected = BigInt(stamp);
      lowerBound = injected;
    }
    const before = now();
    let matches = false;
    let fd;
    try {
      fd = fs.openSync(file, openFlags | fs.constants.O_RDONLY);
      if (!fs.fstatSync(fd).isFile()) return;
      const bytes = Buffer.alloc(4097);
      const length = fs.readSync(fd, bytes);
      if (length < bytes.length) {
        const parsed = JSON.parse(bytes.toString('utf8', 0, length));
        // The observer checks only the revised fixture's exact policy fields.
        matches = parsed?.perMajor === 2 && parsed?.preferStable === true && Object.keys(parsed).length === 2;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['ENOENT', 'ELOOP', 'EACCES', 'EAGAIN'].includes(error.code)) throw error;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    if (matches) {
      observed = true;
      record(dir, 'policyRestored', { lowerBoundNs: lowerBound.toString() });
    } else {
      lowerBound = before;
    }
  }
  return { sample, start: () => {
    const timer = setInterval(sample, every);
    timer.unref();
    return () => clearInterval(timer);
  } };
}

function begin(dir, policyPath) {
  if (process.env.WORKRELAY_BENCHMARK_SEGMENTS !== '1') return undefined;
  fs.writeFileSync(marks(dir), '', { flag: 'wx', mode: 0o600 });
  const observer = watchPolicy(dir, policyPath);
  const stop = observer.start();
  return {
    record: (phase, details) => record(dir, phase, details),
    sample: observer.sample,
    finish() {
      stop();
      observer.sample();
      const report = { schemaVersion: 1, clock: 'monotonic-ns', pollTargetMs, marks: trace(dir) };
      fs.writeFileSync(path.join(dir, 'phases.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
  };
}

function summarize(report) {
  const entries = report.marks;
  const toNs = entry => entry ? BigInt(entry.ns) : undefined;
  const span = (start, end) => start === undefined || end === undefined || end < start
    ? null : Number(end - start) / 1_000_000;
  const after = (phase, start, qualifies = () => true) => start === undefined ? undefined
    : entries.find(entry => entry.phase === phase && toNs(entry) >= start && qualifies(entry));
  const faultAt = toNs(entries.find(entry => entry.phase === 'faultInjected'));
  const failure = toNs(after('failureReady', faultAt));
  const feedback = toNs(after('failureFeedbackSent', failure));
  const restored = after('policyRestored', faultAt);
  const repaired = toNs(restored);
  const nextCheck = toNs(after('verifyRequested', feedback, entry => entry.attempt > 1));
  const check = after('verifyFinished', nextCheck, entry => entry.passed === entry.total);
  const passed = toNs(check);
  const started = toNs(after('verifyStarted', nextCheck, entry => entry.attempt === check?.attempt));
  const turn = toNs(after('turnCompleted', repaired, entry => entry.status === 'completed'));
  const closed = toNs(after('providerClosed', turn));
  const handoff = toNs(after('handoffStarted', passed));
  const confirmed = toNs(after('handoffConfirmed', handoff));
  return {
    failureReadyToFeedbackMs: span(failure, feedback),
    feedbackToFirstCommandMs: span(feedback, toNs(after('commandStarted', feedback))),
    feedbackToRestoredMs: span(feedback, repaired),
    restorationObservationWindowMs: restored ? span(BigInt(restored.lowerBoundNs), repaired) : null,
    restoredToNextVerifyMs: span(repaired, nextCheck),
    restoredToTurnCompleteMs: span(repaired, turn),
    turnCompleteToProviderClosedMs: span(turn, closed),
    providerClosedToNextVerifyMs: span(closed, nextCheck),
    nextVerifyToPassMs: span(nextCheck, passed),
    finalVerifyMs: span(started, passed),
    passToConfirmedMs: span(passed, confirmed),
    handoffToConfirmedMs: span(handoff, confirmed),
    feedbackToConfirmedAndTurnCompleteMs: span(feedback, turn !== undefined && confirmed !== undefined
      ? turn > confirmed ? turn : confirmed : undefined),
    snapshot: entries.find(entry => entry.phase === 'snapshotPhases')?.durationsMs ?? null
  };
}

module.exports = { begin, record, watchPolicy, summarize };
