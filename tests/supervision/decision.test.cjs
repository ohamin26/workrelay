'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { buildSync } = require('esbuild');

let tmp;
let rules;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-decision-'));
  const outfile = path.join(tmp, 'decision.cjs');
  buildSync({
    entryPoints: [path.resolve(__dirname, '../../packages/workrelay/src/supervisor/decision.ts')],
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify('test') },
  });
  rules = require(outfile);
});
after(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

const target = {revision:'a'.repeat(40), planSha256:'b'.repeat(64)};
const changed = {...target, revision:'c'.repeat(40)};
const allowed = {access:'allowed'};
const undecided = {access:'needs_input'};
const denied = {access:'denied'};
function row(slot, kind, fields = {}) {
  return {id:slot + '-id', slot, kind, target, retryOf:null, approval:null, attempt:null, ...fields};
}
function attempted(action, status) {
  return {...action, attempt:{id:action.id + '-attempt', at:'2026-01-01T12:00:00Z',
    result:status ? {status, evidenceSha256:'d'.repeat(64)} : null}};
}
function waitFor(action) {
  const {slot, kind, target, retryOf} = action;
  return {id:action.id + '-wait', slot, kind, target, retryOf};
}
function journal(actions, waits = []) {
  return Object.freeze({actions:Object.freeze(actions), waits:Object.freeze(waits),
    run:{runId:'run-id'}, executionSha256:'e'.repeat(64), intake:null});
}
function mode(verifyFirst = false, live = false) {
  return {verifyFirst, live, planSha256:target.planSha256};
}
function facts(actions, {waits = [], verifyFirst = false, live = false} = {}) {
  return rules.interpretJournal(journal(actions, waits), mode(verifyFirst, live));
}
function entry(facts, options, revoked = false) {
  return rules.entryDecision(facts.journal, facts.mode, options, revoked);
}
const initial = row('initial', 'start');
const check0 = row('check-0', 'verify');
const check1 = row('check-1', 'verify');
const restart1 = row('restart-1', 'start');
const restart2 = row('restart-2', 'start');
const repair1 = row('repair-1', 'repair');

test('entry distinguishes permission, exact wait IDs and replayed approval', () => {
  const empty = facts([]);
  assert.deepEqual(entry(empty, allowed),
    {type:'initial', seed:{slot:'initial', kind:'start'}});
  assert.deepEqual(entry(facts([], {verifyFirst:true}), undecided),
    {type:'initial-wait', seed:{slot:'check-0', kind:'verify'}});
  const wait = waitFor(check0);
  const pending = facts([], {waits:[wait], verifyFirst:true});
  const approval = {access:'allowed', wait:wait.id, decision:'reviewed'};
  for (const opts of [allowed, {...approval, wait:'wrong-id'}, {...approval, access:'needs_input'}]) {
    assert.deepEqual(entry(pending, opts),
      {type:'stop', state:'needs_input', reason:'approval_required', waitId:wait.id});
  }
  assert.deepEqual(entry(pending, denied), {type:'revoke'});
  assert.deepEqual(entry(pending, approval, true), {type:'revoke'});
  assert.deepEqual(entry(pending, approval), {type:'approve', wait, decisionId:'reviewed'});
  const accepted = facts([{...check0, approval:{waitingId:wait.id, decisionId:'reviewed'}}],
    {waits:[wait], verifyFirst:true});
  assert.deepEqual(entry(accepted, approval), {type:'proceed'});
  assert.throws(() => entry(accepted, {...approval, decision:'other'}), /another wait/);
  assert.equal(entry(accepted, undecided).reason, 'needs_input');
});

test('an answer wait is scoped to the worker that requested input and its observed revision', () => {
  const finished = attempted(initial, 'failure');
  const outcome = rules.afterTurn(facts([finished]), initial.id, {result:'needs_input', revision:changed.revision});
  assert.deepEqual(outcome, {type:'answer-wait',
    seed:{slot:'answer-' + initial.id, kind:'start', retryOf:null, target:changed}});
  const answer = row(outcome.seed.slot, 'start', {target:changed});
  const wait = waitFor(answer);
  const pending = facts([finished], {waits:[wait]});
  assert.deepEqual(entry(pending, allowed),
    {type:'stop', state:'needs_input', reason:'needs_input', waitId:wait.id});
  const accepted = {...answer, approval:{waitingId:wait.id, decisionId:'answer'}};
  assert.deepEqual(rules.nextAction(facts([finished, accepted], {waits:[wait]})),
    {type:'worker', worker:{kind:'work', action:accepted, live:false}});
});

test('restart slots depend on actual attempts and remain spent after resume', () => {
  const started = attempted(initial, 'failure');
  const interrupted = action => rules.afterTurn(facts(action), action.at(-1).id, {result:'interrupted'});
  assert.deepEqual(interrupted([started]), {type:'restart', seed:{slot:'restart-1', kind:'start'}});
  const reserved = facts([started, restart1]);
  assert.equal(reserved.status.restarts, 0);
  assert.deepEqual(rules.nextAction(reserved), {type:'worker', worker:{kind:'recover', action:restart1, live:false}});
  const recovered = attempted(restart1, 'failure');
  assert.deepEqual(interrupted([started, recovered]), {type:'restart', seed:{slot:'restart-2', kind:'start'}});
  const terminal = [started, recovered, attempted(restart2, 'failure')];
  assert.equal(facts(terminal).status.restarts, 2);
  assert.equal(interrupted(terminal).reason, 'restart_limit');
  const completed = [...terminal.slice(0, -1), attempted(restart2, 'success')];
  assert.deepEqual(rules.afterTurn(facts(completed), restart2.id, {result:'completed', revision:changed.revision}),
    {type:'check', seed:{slot:'check-3', kind:'verify', target:changed, retryOf:null}});
});

test('receipt presence, committed results and live delivery control recovery', () => {
  const decide = (action, live, exists) =>
    rules.deliveryDecision(rules.nextAction(facts([action], {live})).worker, exists);
  assert.deepEqual(decide(initial, false, false), {type:'deliver'});
  assert.throws(() => decide(initial, false, true), /journal sequence/);
  const pending = attempted(initial);
  assert.deepEqual(decide(pending, false, false), {type:'probe', attempt:pending.attempt});
  assert.deepEqual(decide(pending, true, false), {type:'unknown_delivery'});
  for (const status of ['success', 'failure']) {
    const recorded = attempted(initial, status);
    for (const live of [true, false]) {
      assert.deepEqual(decide(recorded, live, false), {type:'unknown_delivery'});
      for (const action of [pending, recorded]) {
        assert.deepEqual(decide(action, live, true), {type:'read', attempt:action.attempt});
      }
    }
  }
  assert.equal(rules.afterTurn(facts([attempted(initial)]), initial.id, {result:'unknown_delivery'}).reason,
    'unknown_delivery');
  assert.throws(() => rules.afterTurn(facts([attempted(initial)]), initial.id,
    {result:'completed', revision:target.revision}), /journal sequence/);
});

test('early checks spend failed repair observations without making them the final check', () => {
  const worker = attempted(initial, 'success');
  const early = row('early-' + worker.attempt.id, 'verify', {target:changed});
  for (const [observation, count] of [[early, 0], [attempted(early), 0],
    [attempted(early, 'success'), 0], [attempted(early, 'failure'), 1]]) {
    const beforeCheck = facts([worker, observation], {live:true});
    assert.deepEqual(beforeCheck.status, {run:null, restarts:0, repairs:count});
    assert.equal(rules.nextAction(beforeCheck).worker.action.id, worker.id);
    const finalCheck = rules.nextAction(facts([worker, observation, check1], {live:true}));
    assert.deepEqual(finalCheck, {type:'verify', check:check1});
  }
});

test('a pending repair first reopens its exact failed observation and an attempted repair reads worker evidence', () => {
  const failed = attempted(check0, 'failure');
  const result = {action:'repair', attempt:1, revision:target.revision, data:{}};
  for (const actions of [[failed], [failed, repair1]]) {
    const current = facts(actions, {verifyFirst:true});
    assert.deepEqual(current.status, {run:failed.id, restarts:0, repairs:0});
    assert.deepEqual(rules.nextAction(current), {type:'verify', check:failed});
    assert.deepEqual(rules.nextAction(current, {checkId:failed.id, result}),
      {type:'repair', result, seed:{slot:'repair-1', kind:'repair', target, retryOf:null}});
  }
  const pending = facts([failed, repair1], {verifyFirst:true});
  assert.throws(() => rules.nextAction(pending, {checkId:failed.id, result:{...result, attempt:2}}), /journal sequence/);
  const repairing = attempted(repair1);
  const attemptedRepair = facts([failed, repairing], {verifyFirst:true});
  assert.deepEqual(attemptedRepair.status, {run:failed.id, restarts:0, repairs:1});
  assert.deepEqual(rules.nextAction(attemptedRepair),
    {type:'worker', worker:{kind:'repair', action:repairing, live:false}});
  const passed = attempted(check1, 'success');
  const afterRepair = facts([failed, attempted(repair1, 'success'), passed], {verifyFirst:true});
  const verification = {action:'verified', run:passed.id, head:target.revision, revision:target.revision};
  assert.deepEqual(rules.nextAction(afterRepair, {checkId:passed.id, result:verification}),
    {type:'verified', result:verification});
  assert.throws(() => rules.nextAction(afterRepair, {checkId:failed.id, result:verification}), /journal sequence/);
  assert.equal(rules.nextAction(afterRepair, {checkId:passed.id, result:{action:'stop', reason:'handoff_blocked'}}).reason,
    'handoff_blocked');
});

test('unrecognized, misbound or premature records cannot become decisions', () => {
  const failed = attempted(initial, 'failure');
  const missingApproval = row('answer-' + initial.id, 'start');
  const wrongWait = waitFor(row('unexpected', 'start'));
  for (const actions of [
    [row('unexpected', 'start')], [check0], [initial, check1], [failed, check1],
    [failed, restart2], [attempted(initial, 'success'), restart1], [failed, missingApproval],
    [attempted(initial), row('early-wrong-attempt', 'verify')],
    [attempted(initial), row('early-' + attempted(initial).attempt.id, 'start')],
    [{...initial, retryOf:'old-action'}], [{...initial, target:{...target, planSha256:'e'.repeat(64)}}],
    [{...initial, approval:{waitingId:'missing', decisionId:'answer'}}],
  ]) {
    assert.throws(() => facts(actions, {live:true}), /journal sequence/, actions.map(row => row.slot).join(', '));
  }
  assert.throws(() => facts([failed], {waits:[wrongWait]}), /journal sequence/);
  const malformed = journal([failed], [wrongWait]);
  assert.deepEqual(rules.entryDecision(malformed, mode(), denied, false), {type:'revoke'});
  assert.deepEqual(rules.entryDecision(malformed, mode(), allowed, true), {type:'revoke'});
  assert.throws(() => facts([attempted(check0), repair1], {verifyFirst:true}), /journal sequence/);
  assert.throws(() => facts([attempted(check0, 'failure'), {...repair1, target:changed}], {verifyFirst:true}),
    /journal sequence/);
});
