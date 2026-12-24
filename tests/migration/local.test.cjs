'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const scripts = path.resolve(__dirname, '../../skills/workrelay/scripts');
const providerScript = path.join(__dirname, 'local-provider.cjs');
const runtime = process.env.WORKRELAY_MIGRATION_LOCAL_RUNTIME;
const source = 'Inspect the synthetic report. 한글\n';
const task = 'local-contract';
const target = { target: 'example/synthetic', base: 'main' };
const criterion = { id: 'report', kind: 'scope', required: true, method: 'Read report', outcome: 'Report is correct' };
const notes = {
  task, decisions: ['Preserve partial report.'], failures: [], remaining: [],
  additionalRequirements: [], lastCheck: 'No checks yet.', lastRun: null, nextAction: 'Edit report.',
};
const digest = value => createHash('sha256').update(value).digest('hex');
const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";

// Run both runtimes through the same entry point contract. Build an independent
// fixture for every scenario. All digest assertions use the actual record bytes.
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-local-contract-')));
  const records = path.join(root, 'records');
  const workspace = path.join(root, 'workspace');
  const bin = path.join(root, 'bin');
  const tracePath = path.join(root, 'provider.ndjson');
  const forbidden = path.join(root, 'forbidden.ndjson');
  t.after(() => {
    try {
      if (fs.existsSync(forbidden)) assert.fail(`Unexpected command calls:\n${fs.readFileSync(forbidden, 'utf8')}`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  for (const dir of [records, workspace, bin]) fs.mkdirSync(dir, { mode: 0o700 });
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, HOME: root,
    LANG: 'C.UTF-8', TZ: 'UTC', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z',
    WORKRELAY_LOCAL_TRACE: tracePath, WORKRELAY_LOCAL_WORKSPACE: workspace,
  };
  for (const command of ['gh', 'curl', 'ssh', 'wget', 'tmux', 'pstack', 'omx']) {
    fs.writeFileSync(path.join(bin, command), `#!/bin/sh\nprintf '%s\\n' ${quote(command)} >> ${quote(forbidden)}\nexit 91\n`, { mode: 0o700 });
  }
  function wrapper(name, location = bin) {
    const file = path.join(location, name);
    fs.writeFileSync(file, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(providerScript)} ${quote(name)} "$@"\n`, { mode: 0o700 });
    return file;
  }
  wrapper('codex');
  wrapper('claude');
  const validator = wrapper('validator', root);

  function spawn(binary, args, input = '') {
    const result = spawnSync(binary, args, { cwd: workspace, env, input, encoding: 'utf8', timeout: 15_000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null, `Unexpected signal from ${args[0]}`);
    return result;
  }
  function git(...args) {
    const result = spawn('git', [
      '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=WorkRelay Fixture', '-c', 'user.email=fixture@example.test',
      ...args,
    ]);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  function cli(command, args = [], { status = 0, diagnostic } = {}) {
    const entry = runtime ? [path.resolve(runtime), command] : [path.join(scripts, command + '.rb')];
    const result = spawn(runtime ? process.execPath : 'ruby', [...entry, ...args]);
    assert.equal(result.status, status, `${command} ${args[0] || ''}\n${result.stdout}\n${result.stderr}`);
    if (diagnostic) assert.match(result.stderr, diagnostic);
    else assert.equal(result.stderr, '', `${command} wrote an unexpected diagnostic`);
    assert.doesNotMatch(result.stderr, /Inspect the synthetic report/);
    assert.doesNotMatch(result.stdout, /Inspect the synthetic report/);
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  function write(name, value) {
    const file = path.join(root, name);
    const raw = typeof value === 'string' ? value : JSON.stringify(value) + '\n';
    fs.writeFileSync(file, raw, { mode: 0o600 });
    return file;
  }
  function record(name) {
    const file = path.join(records, `${task}.${name}`);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, `Private record ${name}`);
    return fs.readFileSync(file, 'utf8');
  }
  function recordJson(name) { return JSON.parse(record(name)); }
  function files() { return fs.readdirSync(records).sort(); }
  function snapshot() { return Object.fromEntries(files().map(name => [name, record(name.slice(task.length + 1))])); }
  function trace() {
    if (!fs.existsSync(tracePath)) return [];
    return fs.readFileSync(tracePath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'migration-contract', version: '1.0', sources: ['file', 'chat'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'implementer', verifier: 'independent verifier' },
    verification: [{ method: 'Read fixture scope', outcome: 'Original request is unchanged' }],
    defaults: { target: 'example/suggestion', base: 'draft' },
  });
  const request = write('request.txt', source);
  const criteria = write('criteria.json', [criterion]);
  const notesFile = write('notes.json', notes);
  const intake = ['--intake', path.join(records, `${task}.intake.json`)];
  const select = ['--target', target.target, '--base', target.base];
  const preflight = ['--profile', profile, '--task', task, '--file', request];
  const manage = ['--profile', profile, '--task', task, '--file', request, '--criteria', criteria, '--record'];
  const taskFlags = [...intake, '--request', request];
  return { workspace, cli, write, record, recordJson, files, snapshot, trace, git,
    validator, request, criteria, notesFile, intake, select, preflight, manage, taskFlags };
}

test('local CLI contract from intake through a repaired verification and a permission stop', async t => {
  const f = fixture(t);
  const { cli, record, recordJson, files, snapshot, intake, taskFlags } = f;
  const reject = { status: 64, diagnostic: /^Error:/ };
  assert.equal(cli('intake', [...f.preflight, '--target', target.target], reject), null);
  assert.deepEqual(files(), []);
  const receipt = cli('intake', [...f.preflight, '--record']);
  assert.equal(receipt.source.sha256, digest(source));
  assert.equal(receipt.destination, null);
  assert.equal(receipt.publicationAuthority, 'not_granted');
  assert.deepEqual(recordJson('intake.json'), receipt);
  const receiptPin = digest(record('intake.json'));
  assert.deepEqual(cli('request', ['recover', ...intake], { status: 1 }), { status: 'unavailable' });
  const unexpected = f.write('different.txt', 'Unexpected\n');
  assert.deepEqual(cli('request', ['retain', ...intake, '--file', unexpected], { status: 1 }), { status: 'mismatch' });
  assert.ok(!files().includes(`${task}.request.txt`));
  assert.deepEqual(cli('request', ['retain', ...intake, '--file', f.request]), { status: 'retained' });
  assert.deepEqual(cli('request', ['recover', ...intake]), { status: 'matched' });
  assert.equal(record('request.txt'), source);

  const destination = () => cli('destination', ['show', ...intake]);
  assert.deepEqual(destination(), { publicationAuthority: 'not_granted', source: 'unselected', intakeSha256: receiptPin, destination: null });
  assert.deepEqual(cli('destination', ['confirm', ...intake, ...f.select]), { publicationAuthority: 'not_granted', status: 'confirmed' });
  assert.equal(cli('destination', ['confirm', ...intake, '--target', 'example/replacement', '--base', 'main'], reject), null);
  assert.deepEqual(destination(), { publicationAuthority: 'not_granted', source: 'confirmation', intakeSha256: receiptPin, destination: target });
  assert.equal(digest(record('intake.json')), receiptPin);

  assert.equal(cli('route', [...intake, '--method', 'native', '--skill', 'tdd'], reject), null);
  const route = cli('route', intake);
  assert.equal(route.method, 'native');
  assert.equal(route.owner, 'current-agent');
  assert.equal(route.integrationAuthority, 'none');
  assert.equal(route.intakeSha256, receiptPin);
  const executionPin = digest(record('execution.json'));
  assert.equal(recordJson('execution-seal.json').executionSha256, executionPin);
  assert.deepEqual(cli('route', intake), route);
  const plan = cli('verify', ['plan', ...intake, '--criteria', f.criteria]);
  assert.equal(plan.planSha256, digest(record('verification-plan.json')));
  assert.deepEqual(plan.criteria.map(item => item.id), ['profile-1', 'report']);

  assert.deepEqual(cli('checkpoint', ['save', ...intake, '--notes', f.notesFile]), { status: 'saved' });
  assert.deepEqual(cli('checkpoint', ['resume', ...intake]), { status: 'recovered', publicationAuthority: 'not_granted' });
  const change = {
    previousPlanSha256: plan.planSha256, summary: 'Update the outcome 한글',
    reason: 'Requester supplied a narrower requirement', criteria: [{ ...criterion, outcome: 'Report is corrected' }],
  };
  const proposalFile = f.write('change.json', change);
  const proposal = cli('verify', ['propose', ...intake, '--change', proposalFile]);
  assert.equal(proposal.proposalSha256, digest(JSON.stringify(change)));
  const changeFlags = ['change', ...taskFlags, '--change', proposalFile, '--approval-ref', 'decision-1', '--notes', f.notesFile];
  const beforeApproval = snapshot();
  assert.equal(cli('manage', [...changeFlags, '--approve-change', '0'.repeat(64)], reject), null);
  assert.deepEqual(snapshot(), beforeApproval);
  const approved = cli('manage', [...changeFlags, '--approve-change', proposal.proposalSha256]);
  assert.equal(approved.status, 'changed');
  assert.equal(approved.plan.planVersion, 2);
  const planPin = digest(record('verification-plan@2.json'));
  assert.equal(approved.plan.planSha256, planPin);
  assert.equal(record('approved-plans.sha256'), planPin + '\n');
  assert.deepEqual(recordJson('verification-plan@2.json').userApproval, { proposalSha256: proposal.proposalSha256, reference: 'decision-1' });
  assert.equal(recordJson('checkpoint.json').planSha256, planPin);
  assert.equal(cli('manage', [...changeFlags, '--approve-change', proposal.proposalSha256], reject), null);
  assert.deepEqual(cli('manage', ['recover', ...taskFlags]), { status: 'recovered', notes, plan: approved.plan });
  const wrongNotes = f.write('wrong-notes.json', { ...notes, task: 'different-task' });
  assert.equal(cli('checkpoint', ['save', ...intake, '--notes', wrongNotes], reject), null);

  const revision = '1'.repeat(40);
  const runResult = (state, outcome) => f.write('results.json', {
    planSha256: planPin, revision, state,
    nextAction: state === 'completed' ? '' : 'Correct the fixture report.',
    checks: [
      { id: 'profile-1', status: 'pass', evidence: 'Synthetic fixture unchanged.' },
      { id: 'report', status: outcome, evidence: 'Read report bytes independently.' },
    ],
  });
  const verify = (run, state, outcome, expected) => cli('verify', [
    'record', ...intake, '--run', run, '--results', runResult(state, outcome),
  ], expected);
  const feedback = (run, access = 'allowed', expected) => cli('feedback', [
    ...intake, '--run', run, '--revision', revision, '--access', access,
  ], expected);
  const actions = result => [result.action, result.reason];
  assert.equal(verify('invalid', 'completed', 'fail', reject), null);
  assert.ok(!files().includes(`${task}.invalid.verification.json`));
  const observed = verify('failure', 'blocked', 'fail');
  assert.equal(observed.state, 'blocked');
  assert.equal(observed.counts.scope.fail, 1);
  const red = recordJson('failure.verification.json');
  assert.equal(red.planSha256, planPin);
  assert.equal(red.executionSha256, executionPin);
  assert.equal(red.revision, revision);
  assert.equal(red.priorRunCount, 0);
  const repair = feedback('failure');
  assert.deepEqual(actions(repair), ['repair', 'required_failure']);
  assert.equal(repair.attempt, 1);
  assert.equal(repair.remaining, 1);
  assert.equal(recordJson('repair@1.json').failures[0].outcome, 'Report is corrected');
  const assigned = snapshot();
  assert.deepEqual(actions(feedback('failure')), ['stop', 'already_assigned']);
  assert.deepEqual(snapshot(), assigned);

  // WorkRelay's existing ordering contract has second precision. Wait for the
  // actual next observation slot so the prior record stays genuine.
  await delay(Math.max(0, Date.parse(red.observedAt) + 1050 - Date.now()));
  assert.equal(verify('passed', 'completed', 'pass').state, 'completed');
  assert.deepEqual(actions(feedback('passed')), ['handoff_ready', 'verified']);
  assert.equal(feedback('failure', 'allowed', reject), null);
  assert.equal(recordJson('passed.verification.json').priorRunCount, 1);
  const beforeStatus = snapshot();
  assert.deepEqual(cli('status', [...intake, '--run', 'passed']).state,
    { route: 'valid', plan: 'valid', run: 'verified', destination: 'selected' });
  assert.equal(cli('status', [...intake, '--run', 'invalid/run'], reject), null);
  assert.deepEqual(snapshot(), beforeStatus);
  assert.deepEqual(actions(feedback('passed', 'denied')), ['stop', 'permission_denied']);
  assert.deepEqual(actions(feedback('passed')), ['stop', 'permission_denied']);
  assert.equal(cli('status', [...intake, '--run', 'passed']).actions.handoff.status, 'blocked');
  assert.deepEqual(f.trace(), []);
});

for (const provider of ['codex', 'claude']) {
  test(`local ${provider} supervisor recovers interruption and requires independent re-verification`, t => {
    const f = fixture(t);
    const { cli, record, recordJson, files, snapshot, trace, git, intake } = f;
    git('init', '--quiet', '--initial-branch=main');
    const report = path.join(f.workspace, 'report.md');
    fs.writeFileSync(report, 'original\n');
    git('add', 'report.md');
    git('commit', '--quiet', '-m', 'Initial report');
    const head = git('rev-parse', 'HEAD');
    const prepare = cli('manage', ['prepare', ...f.manage]);
    assert.equal(prepare.status, 'prepared');
    assert.equal(prepare.plan.planSha256, digest(record('verification-plan.json')));
    assert.deepEqual(cli('manage', ['prepare', ...f.manage]), prepare);
    assert.deepEqual(cli('manage', ['save', ...f.taskFlags, '--notes', f.notesFile]), { status: 'saved' });
    const status = () => cli('supervise', ['status', ...intake]);
    assert.deepEqual(status(), { state: 'idle' });
    const args = [
      'run', ...f.taskFlags, '--provider', provider, '--validator', f.validator,
      '--access', 'allowed', '--timeout', '10', '--live-verification=off',
    ];
    const before = snapshot();
    assert.equal(cli('supervise', [...args, '--repair-guidance', 'unknown'], {
      status: 64, diagnostic: /^Cannot start or inspect supervision\./,
    }), null);
    assert.deepEqual(trace(), []);
    assert.deepEqual(snapshot(), before);
    const result = cli('supervise', args);
    assert.equal(result.liveVerification, false);
    const state = status();
    assert.deepEqual([state.state, state.provider, state.restarts, state.repairs, state.notice],
      ['verified', provider, 1, 1, null]);
    assert.equal(state.run, result.run);
    const events = trace();
    assert.deepEqual(events.map(event => event.stage ?? event.check), ['work', 'recover', 'independent', 'repair', 'independent']);
    assert.deepEqual(events.filter(event => event.provider).map(event => event.provider), [provider, provider, provider]);
    const [red, green] = events.filter(event => event.check === 'independent');
    assert.notEqual(red.run, green.run);
    assert.notEqual(red.revision, green.revision);
    assert.deepEqual(red.criteria, green.criteria);
    assert.equal(red.planSha256, prepare.plan.planSha256);
    assert.equal(green.planSha256, red.planSha256);
    assert.equal(state.run, green.run);
    assert.equal(recordJson('checkpoint.json').notes.lastRun, green.run);
    const original = recordJson(red.run + '.verification.json');
    const final = recordJson(green.run + '.verification.json');
    assert.deepEqual([original.state, original.revision, original.priorRunCount], ['blocked', red.revision, 0]);
    assert.deepEqual([final.state, final.revision, final.priorRunCount], ['completed', green.revision, 1]);
    assert.deepEqual(final.checks.map(row => [row.id, row.status, row.evidence]),
      green.criteria.map(row => [row.id, 'pass', 'Read report bytes independently.']));
    assert.equal(final.executionSha256, digest(record('execution.json')));
    assert.equal(recordJson('repair@1.json').run, red.run);
    assert.equal(files().filter(name => name.includes('.repair@')).length, 1);
    assert.equal(fs.readFileSync(report, 'utf8'), 'corrected\n');
    assert.equal(git('rev-parse', 'HEAD'), head);

    fs.writeFileSync(f.request, 'Changed original request.\n');
    const stopped = cli('supervise', args, { status: 1, diagnostic: /"reason":"binding_changed"/ });
    assert.equal(stopped.reason, 'binding_changed');
    assert.deepEqual(trace(), events);
    assert.equal(status().notice.reason, 'binding_changed');
  });
}
