'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const candidate = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const task = 'verification-order';
const revision = 'a'.repeat(40);
const earlier = '2025-04-02T12:00:00Z';
const initial = '2025-04-02T12:00:01Z';
const later = '2025-04-02T12:00:02Z';
const privateRequest = '검증 원문';
const privateEvidence = '비공개 검증 근거';
const privateAction = '비공개 수정 지시';
const orderMessage = /A later or tied verification exists/;
const invalidOrderMessage = /Cannot establish verification order/;

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-verification-order-')));
  const records = path.join(root, 'records');
  const workspace = path.join(root, 'workspace');
  const bin = path.join(root, 'bin');
  const toolLog = path.join(root, 'tool-calls');
  t.after(() => {
    try {
      assert.equal(fs.existsSync(toolLog), false, 'Direct execution called an external tool');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  for (const dir of [records, workspace, bin]) fs.mkdirSync(dir, { mode: 0o700 });
  for (const name of ['git', 'gh', 'codex', 'claude', 'curl', 'ssh', 'pstack', 'tmux', 'validator']) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nprintf "%s\\n" "${0##*/}" >> "$UNEXPECTED_TOOLS"\nexit 93\n', { mode: 0o700 });
  }
  // Drive the actual record command at known instants without sleeping or
  // replacing its clock in production code.
  const clock = path.join(root, 'clock.cjs');
  fs.writeFileSync(clock, `
    const OriginalDate = Date;
    const instant = OriginalDate.parse(process.env.WORKRELAY_FIXTURE_TIME);
    globalThis.Date = class FixedDate extends OriginalDate {
      constructor(...args) { super(...(args.length ? args : [instant])); }
      static now() { return instant; }
    };
  `);
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, HOME: root,
    LANG: 'C.UTF-8', TZ: 'UTC', UNEXPECTED_TOOLS: toolLog,
  };
  function cli(command, args, options = {}) {
    const { expected = 0, diagnostic, time = initial } = options;
    const result = spawnSync(process.execPath, ['--require', clock, candidate, command, ...args], {
      env: { ...env, WORKRELAY_FIXTURE_TIME: time }, cwd: workspace, encoding: 'utf8', timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, expected, `${command} ${args[0]}\n${result.stderr}`);
    if (diagnostic) assert.match(result.stderr, diagnostic);
    else assert.equal(result.stderr, '');
    if (expected !== 0) assert.equal(result.stdout, '');
    for (const text of [privateRequest, privateEvidence, privateAction]) {
      assert.ok(!(result.stdout + result.stderr).includes(text), 'Private data in command output');
    }
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  function write(name, value) {
    const file = path.join(root, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode: 0o600 });
    return file;
  }
  function file(suffix) { return path.join(records, `${task}.${suffix}`); }
  function observation(run) { return JSON.parse(fs.readFileSync(file(`${run}.verification.json`))); }
  function snapshot() {
    return Object.fromEntries(fs.readdirSync(records).map(name => {
      const record = path.join(records, name);
      const stat = fs.lstatSync(record, { bigint: true });
      const digest = stat.isSymbolicLink() ? fs.readlinkSync(record)
        : createHash('sha256').update(fs.readFileSync(record)).digest('hex');
      return [name, { inode: stat.ino, modified: stat.mtimeNs, mode: stat.mode, digest }];
    }));
  }
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'verify-order', version: '1.0', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'current agent', verifier: 'independent verifier' },
    verification: [{ method: 'Read document', outcome: 'Document is complete' }],
  });
  const request = write('request.txt', privateRequest + '\n');
  const criteria = write('criteria.json', [
    { id: 'scope', kind: 'scope', required: true, method: 'Inspect candidate', outcome: 'No unexpected edits' },
  ]);
  const intake = ['--intake', file('intake.json')];
  const plan = cli('manage', [
    'prepare', '--profile', profile, '--task', task, '--file', request,
    '--target', 'fixture/report', '--base', 'main', '--criteria', criteria, '--record',
  ]).plan;

  return {
    file, observation, snapshot,
    record(run, { time = initial, state = 'completed', scope = 'pass', ...options } = {}) {
      const results = write('results.json', {
        planSha256: plan.planSha256, revision, state,
        nextAction: state === 'completed' ? '' : privateAction,
        checks: [
          { id: 'profile-1', status: 'pass', evidence: privateEvidence },
          { id: 'scope', status: scope, evidence: privateEvidence },
        ],
      });
      return cli('verify', ['record', ...intake, '--run', run, '--results', results], { ...options, time });
    },
    feedback(run, options) {
      return cli('feedback', [...intake, '--run', run, '--revision', revision, '--access', 'allowed'], options);
    },
    status(run) {
      const before = snapshot();
      const result = cli('status', run ? [...intake, '--run', run] : intake);
      assert.equal(result.run, run ?? null);
      assert.deepEqual(snapshot(), before, 'status changed the record directory');
      return result;
    },
  };
}

function blocked(f, run, { state = 'verified', diagnostic = orderMessage, statusDiagnostic = diagnostic } = {}) {
  const before = f.snapshot();
  const result = f.status(run);
  assert.equal(result.state.run, state);
  assert.equal(result.actions.handoff.status, 'blocked');
  assert.match(result.actions.handoff.reason, statusDiagnostic);
  f.feedback(run, { expected: 64, diagnostic });
  assert.deepEqual(f.snapshot(), before, 'Rejected feedback modified a record');
}

test('later failed verification at the same revision blocks old handoff and permits one repair assignment', t => {
  const f = fixture(t);
  assert.equal(f.record('original').counts.scope.pass, 1);
  assert.equal(f.observation('original').priorRunCount, 0);
  assert.equal(f.status('original').actions.handoff.status, 'allowed');
  assert.equal(f.feedback('original').action, 'handoff_ready');
  assert.equal(f.status().state.run, 'not_selected');

  const before = f.snapshot();
  f.record('false-pass', { scope: 'fail', expected: 64, diagnostic: /required check failed/ });
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.record('late-failure', { time: later, state: 'blocked', scope: 'fail' }).counts.scope.fail, 1);
  assert.equal(f.observation('late-failure').priorRunCount, 1);
  blocked(f, 'original');
  assert.equal(f.status('late-failure').actions.handoff.status, 'blocked');
  const repair = f.feedback('late-failure');
  assert.equal(repair.action, 'repair');
  assert.equal(repair.attempt, 1);
  assert.equal(repair.remaining, 1);
  const assigned = f.snapshot();
  assert.equal(f.feedback('late-failure').reason, 'already_assigned');
  assert.deepEqual(f.snapshot(), assigned);
  const packet = JSON.parse(fs.readFileSync(f.file('repair@1.json')));
  assert.equal(packet.owner, 'current-agent');
  assert.equal(packet.method, 'native');
  assert.equal(packet.executionSha256, f.observation('late-failure').executionSha256);
});

test('timestamp tie blocks handoff and feedback for both completed runs', t => {
  const f = fixture(t);
  f.record('first');
  f.record('second');
  const first = f.observation('first');
  const second = f.observation('second');
  assert.equal(first.observedAt, initial);
  assert.equal(second.observedAt, initial);
  assert.equal(second.priorRunCount, 1);
  blocked(f, 'first');
  blocked(f, 'second');
});

test('append counts block an older pass when the observation clock goes backward', t => {
  const f = fixture(t);
  f.record('passed');
  f.record('clock-rollback', { time: earlier, state: 'blocked', scope: 'fail' });
  assert.equal(f.observation('clock-rollback').observedAt, earlier);
  assert.equal(f.observation('clock-rollback').priorRunCount, 1);
  blocked(f, 'passed');
  blocked(f, 'clock-rollback', { state: 'not_verified', statusDiagnostic: /Choose a completed verification run/ });
});

test('damaged and missing preceding evidence prevent handoff even with a valid selected run', t => {
  const f = fixture(t);
  f.record('previous', { time: earlier });
  f.record('selected', { time: later });
  assert.equal(f.status('selected').actions.handoff.status, 'allowed');

  const prior = f.observation('previous');
  const previousFile = f.file('previous.verification.json');
  fs.writeFileSync(previousFile, JSON.stringify({ ...prior, observedAt: 'unparseable' }) + '\n');
  blocked(f, 'selected', { diagnostic: invalidOrderMessage });
  fs.writeFileSync(previousFile, '{ "schemaVersion": 1, "schemaVersion": 1 }\n');
  blocked(f, 'selected', { diagnostic: /valid JSON without duplicate keys/ });
  fs.unlinkSync(previousFile);
  blocked(f, 'selected', { diagnostic: invalidOrderMessage });
});

test('a wrong binding pin and malformed observations cannot authorize handoff', t => {
  const f = fixture(t);
  f.record('selected');
  const selected = f.observation('selected');
  const filename = f.file('selected.verification.json');
  const raw = fs.readFileSync(filename);
  fs.writeFileSync(filename, JSON.stringify({ ...selected, executionSha256: 'b'.repeat(64) }) + '\n');
  const wrongBinding = f.status('selected');
  assert.equal(wrongBinding.state.run, 'not_verified');
  assert.equal(wrongBinding.actions.handoff.status, 'blocked');
  assert.match(wrongBinding.actions.handoff.reason, /does not pin the selected execution binding/);
  const before = f.snapshot();
  const decision = f.feedback('selected');
  assert.deepEqual([decision.action, decision.reason], ['reverify', 'binding_changed']);
  assert.deepEqual(f.snapshot(), before);

  const checks = selected.checks.map(check => ({ ...check, method: 'Unapproved method' }));
  fs.writeFileSync(filename, JSON.stringify({ ...selected, checks }) + '\n');
  blocked(f, 'selected', { state: 'not_verified', diagnostic: /does not match the original criteria/ });
  fs.writeFileSync(filename, raw);

  fs.appendFileSync(f.file('execution.json'), '\n');
  const invalidBinding = f.status('selected');
  assert.equal(invalidBinding.state.route, 'invalid');
  assert.equal(invalidBinding.state.run, 'not_verified');
  assert.equal(invalidBinding.actions.handoff.status, 'blocked');
  const afterTampering = f.snapshot();
  const bindingError = /differs from the explicitly selected route/;
  f.feedback('selected', { expected: 64, diagnostic: bindingError });
  f.record('with-invalid-binding', { expected: 64, diagnostic: bindingError });
  assert.deepEqual(f.snapshot(), afterTampering);
});
