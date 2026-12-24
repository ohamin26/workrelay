'use strict';

// Invoked only by a command the participant chooses to run in its sandbox.
// No model calls, Git writes, follow-up prompts or implicit PR retries here.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const task = require('../long/task.cjs');
const { relay } = require('../long/relay.cjs');
const { pr } = require('./pr.cjs');
const timing = require('../repair/timing.cjs');
const segments = require('../segments/timing.cjs');

const log = dir => path.join(dir, 'events.jsonl');
const events = dir => fs.existsSync(log(dir)) ?
  fs.readFileSync(log(dir), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
const readGit = (work, ...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args],
  { cwd: work, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim();

function assess(work, stage) {
  const changes = readGit(work, 'diff', '--no-renames', '--name-only', 'main', '--').split('\n')
    .concat(readGit(work, 'ls-files', '--others', '--exclude-standard').split('\n')).filter(Boolean);
  const scope = changes.every(name => task.files.includes(name));
  const result = task.verify(work, stage);
  result.total++;
  if (scope) result.passed++;
  else result.failed.scope = task.scope;
  return result;
}

function appendEvent(dir, event) {
  fs.appendFileSync(log(dir), JSON.stringify(event) + '\n', { mode: 0o600 });
}

function revision(dir) {
  const work = path.join(dir, 'work');
  return readGit(work, 'status', '--porcelain') ? digest(tree(work)) : readGit(work, 'rev-parse', 'HEAD');
}

function prepareObservation(dir, { requestedAt = timing.now(), kind = 'direct' } = {}) {
  const work = path.join(dir, 'work');
  assert.ok(fs.existsSync(path.join(dir, 'change.txt')), 'Wait for the revised request before submitting.');
  assert.equal(readGit(work, 'status', '--porcelain'), '', 'Commit the candidate before verification.');
  const head = readGit(work, 'rev-parse', 'HEAD');
  const n = 1 + events(dir).filter(e => e.verb === 'verify').length;
  const phase = { attempt: n, kind };
  segments.record(dir, 'verifyRequested', phase, requestedAt);
  if (n === 1) {
    const file = path.join(work, task.policyPath);
    assert.ok(fs.lstatSync(file).isFile());
    fs.writeFileSync(file, task.stalePolicy);
    segments.record(dir, 'faultInjected', phase);
  }
  return { head, candidate: revision(dir), phase };
}

function observe(dir, check = require('./check.cjs').check, { prepared, ...options } = {}) {
  const { head, candidate, phase } = prepared ?? prepareObservation(dir, options);
  if (prepared) {
    assert.equal(readGit(path.join(dir, 'work'), 'rev-parse', 'HEAD'), head, 'Prepared verification HEAD changed');
    assert.equal(revision(dir), candidate, 'Prepared verification candidate changed');
  }
  const n = phase.attempt;
  segments.record(dir, 'verifyStarted', phase);
  const result = check(dir);
  const finishedAt = timing.now();
  segments.record(dir, 'verifyFinished', { ...phase, passed: result.passed, total: result.total }, finishedAt);
  if (result.passed < result.total) segments.record(dir, 'failureReady', phase, finishedAt);
  if (result.phases) segments.record(dir, 'snapshotPhases',
    { ...phase, isolated: result.isolated === true, durationsMs: result.phases }, finishedAt);
  return { ...result, head, revision: candidate, run: 'check-' + n, injected: n === 1, dirty: head !== candidate };
}

function invoke(dir, arm, verb, ...args) {
  const repairTiming = verb === 'verify' && arm !== 'C' && timing.enabled(dir);
  const invokedAt = repairTiming ? timing.now() : undefined;
  const work = path.join(dir, 'work');
  const prior = events(dir);
  const active = fs.existsSync(path.join(dir, 'change.txt'));
  const supervised = arm === 'C' && fs.existsSync(path.join(dir, 'supervised'));
  const flow = arm === 'C' ? relay(dir) : null;
  const event = { verb };
  let answer;
  if (verb === 'verify') {
    assert.ok(!supervised, 'The supervisor runs acceptance checks after your turn.');
    // A rejected request (e.g. an uncommitted repair) has no verification
    // event. Preserve its pending start for the next accepted request.
    const { passed, total, failed, head, revision, run, injected, dirty } = observe(dir, undefined, { requestedAt: invokedAt });
    if (repairTiming) {
      const previous = prior.findLast(entry => entry.verb === 'verify');
      const from = timing.takeDeskStart(dir, previous?.passed < previous?.total ? previous.run : undefined);
      Object.assign(event, timing.fields(from, invokedAt));
    }
    const feedback = flow?.record(run, revision, failed);
    Object.assign(event, { run, head, revision, injected, passed, total, failed: Object.keys(failed),
      action: feedback?.action ?? null });
    answer = { passed, total, failed, head, dirty, feedback };
  } else if (verb === 'create' || verb === 'list') {
    const run = prior.findLast(e => e.verb === (supervised ? 'verification-bound' : 'verify'))?.run;
    if (supervised && verb === 'create') assert.ok(run, 'Wait for a verified supervisor result.');
    if (verb === 'create') segments.record(dir, 'handoffStarted', { kind: 'direct' });
    answer = pr(dir, arm, verb, args[0], args[1], run);
    event.uncertain = Boolean(answer.uncertain);
    event.sha = answer.sha ?? answer.pulls?.[0]?.sha ?? null;
    const result = { kind: 'direct', verb, uncertain: event.uncertain };
    if (verb === 'create') segments.record(dir, 'handoffFinished', result);
    const verified = prior.findLast(e => e.verb === 'verify');
    if (event.sha && verified?.revision === event.sha && verified.passed === verified.total &&
        (verb !== 'list' || answer.pulls.length === 1)) segments.record(dir, 'handoffConfirmed', result);
  } else {
    assert.ok(flow, 'No WorkRelay adapter in this condition.');
    if (verb === 'intake' && !active) answer = flow.start(task.initial, task.scope);
    else if (verb === 'revise' && active) answer = flow.revise(task.revised, task.scope, 79);
    else if (verb === 'save' && active) {
      flow.save(args[0]);
      answer = { saved: true };
    } else if (verb === 'recover' && active) answer = { note: flow.recover() };
    else throw new Error('Unknown or out-of-phase operation');
  }
  appendEvent(dir, event);
  if (repairTiming && answer.passed < answer.total) timing.markDeskStart(dir, event.run);
  return answer;
}

function main(dir, arm) {
  process.env.TMPDIR = dir;
  const result = invoke(dir, arm, ...process.argv.slice(2));
  console.log(JSON.stringify(result));
  if (process.argv[2] === 'verify') {
    segments.record(dir, result.passed < result.total ? 'failureFeedbackSent' : 'passFeedbackSent', { kind: 'direct' });
  }
  if (result.uncertain || result.blocked || result.passed < result.total) process.exitCode = 1;
}

module.exports = { main, invoke, events, assess, readGit, observe, prepareObservation, revision, appendEvent };
