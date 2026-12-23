'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const scripts = path.resolve(__dirname, '../../../skills/workrelay/scripts');
const task = 'sample';
const behaviorIds = ['api', 'cli', 'policy', 'tests'];
const criterionIds = [...behaviorIds, 'scope'];
const method = 'Run the independent check for this outcome on the candidate Git commit.';

function relay(dir, { managed = false } = {}) {
  assert.ok(path.isAbsolute(dir));
  const work = path.join(dir, 'work');
  const records = path.join(dir, 'records');
  const intake = path.join(records, task + '.intake.json');

  function write(name, value) {
    const file = path.join(dir, name + '.json');
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    return file;
  }

  function read(name) {
    return JSON.parse(fs.readFileSync(path.join(records, name), 'utf8'));
  }

  function ruby(args) {
    return JSON.parse(execFileSync('ruby', args, {
      cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
    }));
  }

  function call(name, ...args) {
    return ruby([path.join(scripts, name + '.rb'), ...args]);
  }

  function verify(operation, ...args) {
    return call('verify', operation, '--intake', intake, ...args);
  }

  function matchesRequest() {
    // Check the original file with WorkRelay's real reader and fingerprint
    // routine. The benchmark supplies an immutable request file at recovery.
    const result = ruby(['-r', path.join(scripts, 'request.rb'), '-e', [
      'receipt = WorkRelayVerify.intake_snapshot(ARGV.fetch(0))',
      'text = WorkRelayIntake.read_regular("request.txt", WorkRelayIntake::REQUEST_LIMIT, "File request")',
      'puts JSON.generate(WorkRelayRequest.matches?(receipt, text))'
    ].join("\n"), intake]);
    return result === true;
  }

  function criteria(requirements, scope) {
    assert.deepEqual(Object.keys(requirements).sort(), behaviorIds.toSorted());
    return criterionIds.map(id => ({
      id, kind: id === 'scope' ? 'scope' : 'behavior', required: true, method,
      outcome: id === 'scope' ? scope : requirements[id]
    }));
  }

  function outcomes(plan) {
    return Object.fromEntries(plan.criteria.filter(({ id }) => criterionIds.includes(id))
      .map(({ id, outcome }) => [id, outcome]));
  }

  function start(requirements, scope) {
    const checks = criteria(requirements, scope);
    fs.mkdirSync(records, { mode: 0o700 });
    const profile = write('profile', {
      schemaVersion: 1, id: 'benchmark', version: '1', sources: ['file'],
      workspace: { mode: 'current', path: 'work' }, recordsDir: 'records',
      roles: { implementer: 'native', verifier: 'native' },
      verification: [{
        method: 'Compare the original request file with the intake fingerprint.',
        outcome: 'The original work request remains available unchanged.'
      }]
    });
    const args = ['--profile', profile, '--task', task, '--file', 'request.txt', '--record',
      '--target', 'example/semver', '--base', 'main'];
    if (managed) {
      const result = call('manage', 'prepare', ...args, '--criteria', write('criteria', checks));
      assert.equal(result.status, 'prepared');
      assert.equal(result.intake, intake);
      return outcomes(result.plan);
    }
    call('intake', ...args);
    const plan = verify('plan', '--criteria', write('criteria', checks));
    assert.equal(call('route', '--intake', intake).status, 'ready');
    return outcomes(plan);
  }

  function revise(requirements, scope, issue = 77) {
    assert.ok(managed ? [89, 94, 98, 104, 112].includes(issue) : [77, 79].includes(issue));
    const previous = verify('current');
    const change = write('change-' + previous.planVersion, {
      previousPlanSha256: previous.planSha256,
      summary: 'Apply the scripted benchmark requirement change.',
      reason: 'Issue ' + issue + ' supplies updated acceptance criteria at the change stage.',
      criteria: criteria(requirements, scope)
    });
    const proposal = verify('propose', '--change', change);
    if (managed) {
      const result = call('manage', 'change', '--intake', intake, '--request', 'request.txt',
        '--change', change, '--approve-change', proposal.proposalSha256, '--approval-ref', 'issue-' + issue + '-operator-change',
        '--notes', checkpointNotes('The operator approved the requirements in change.txt.'));
      assert.equal(result.status, 'changed');
      return outcomes(result.plan);
    }
    // The benchmark script plays the same requestor in all three conditions.
    // This reference is specific to the fixture's explicit approval event.
    const plan = verify('revise', '--change', change, '--approve-change', proposal.proposalSha256,
      '--approval-ref', issue === 79 ? 'issue-79-operator-change' : 'issue-77-scripted-change');
    return outcomes(plan);
  }

  function lastObservation() {
    const prefix = task + '.';
    const suffix = '.verification.json';
    return fs.readdirSync(records).filter(name => name.startsWith(prefix) && name.endsWith(suffix))
      .map(read).sort((a, b) => b.priorRunCount - a.priorRunCount)[0];
  }

  function checkpointNotes(note) {
    const last = lastObservation();
    assert.ok(typeof note === 'string' && note.trim().length > 0 && [...note].length <= 450);
    return write('notes-' + fs.readdirSync(dir).length, {
      task, decisions: [note], failures: [], remaining: [], additionalRequirements: [],
      lastRun: last?.run ?? null,
      lastCheck: last ? 'See the latest independent verification results.' : 'No independent verification yet.',
      nextAction: 'Continue against the active benchmark requirements after recovery.'
    });
  }

  function save(note) {
    const notes = checkpointNotes(note);
    const result = managed
      ? call('manage', 'save', '--intake', intake, '--request', 'request.txt', '--notes', notes)
      : call('checkpoint', 'save', '--intake', intake, '--notes', notes);
    assert.equal(result.status, 'saved');
  }

  function recover() {
    assert.ok(matchesRequest(), 'Original request does not match intake');
    assert.equal(call('checkpoint', 'resume', '--intake', intake).status, 'recovered');
    return read(task + '.checkpoint.json').notes.decisions[0];
  }

  function record(run, sha, failedIds) {
    assert.match(sha, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
    assert.match(run, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(Object.keys(failedIds).every(id => criterionIds.includes(id)));
    const plan = verify('current');
    const failures = { ...failedIds };
    if (!matchesRequest()) failures['profile-1'] = 'The original request does not match the intake.';
    const checks = plan.criteria.map(({ id }) => {
      const failed = Object.hasOwn(failures, id);
      return { id, status: failed ? 'fail' : 'pass',
        evidence: failed ? failures[id] : 'The corresponding benchmark check passed.' };
    });
    const blocked = checks.some(check => check.status === 'fail');
    const results = write('results-' + run, {
      planSha256: plan.planSha256, revision: sha, checks,
      state: blocked ? 'blocked' : 'completed',
      nextAction: blocked ? 'Address the failed criteria and rerun the full active verification plan.' : ''
    });

    // WorkRelay stores whole seconds and treats equal timestamps as ambiguous.
    // In fast rechecks, include the wait for an unambiguous record in trial time.
    const last = lastObservation();
    if (last) {
      const remaining = Date.parse(last.observedAt) + 1000 - Date.now();
      assert.ok(remaining <= 1000, 'Verification clock moved backwards');
      if (remaining > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, remaining);
    }
    verify('record', '--run', run, '--results', results);
    const { action, reason, attempt } = call('feedback', '--intake', intake, '--run', run,
      '--revision', sha, '--access', 'allowed');
    const packet = action === 'repair' ? read(task + '.repair@' + attempt + '.json') : null;
    return { action, reason, failures: Object.fromEntries((packet?.failures ?? [])
      .map(({ id, evidence }) => [id, evidence])) };
  }

  return { start, revise, save, recover, record };
}

module.exports = { relay };
