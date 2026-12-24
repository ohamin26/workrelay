'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture, diagnostic, ids } = require('../supervision/integration-fixture.cjs');
const { assertIsolated, executable, installed, inventory, links, mkdir, project, scratch, unpack } =
  require('./install-support.cjs');

function node(args, { cwd, env }, expected = 0) {
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 75_000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return result;
}

function installedCopies(t) {
  const root = scratch();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const artifacts = mkdir(path.join(root, 'artifacts'));
  node([path.join(project, 'scripts/pack-workrelay.cjs'), '--out-dir', artifacts],
    { cwd: root, env: process.env });
  const archives = fs.readdirSync(artifacts).filter(name => name.endsWith('.tgz'));
  assert.equal(archives.length, 1);
  const extraction = path.join(root, 'extracted');
  const pkg = unpack(path.join(artifacts, archives[0]), extraction);
  const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json')));
  assert.equal(manifest.name, 'workrelay');
  const bin = links(path.join(root, 'bin'), { node: process.execPath });
  const copies = {};
  // Retain a previously installed copy before installing the second one.
  for (const [slot, host] of [['retained', 'claude-code'], ['current', 'codex']]) {
    const home = mkdir(path.join(root, slot));
    node([path.join(pkg, 'bin/workrelay.cjs'), 'init', '--agent', host],
      { cwd: home, env: { HOME: home, PATH: bin } });
    const payload = installed(home, host);
    assertIsolated(payload);
    copies[slot] = { home, payload, runtime: path.join(payload, 'runtime/workrelay.cjs') };
  }
  fs.rmSync(extraction, { recursive: true });
  fs.rmSync(artifacts, { recursive: true });
  return copies;
}

function recover(f, installation, args, expected = 0) {
  const cwd = path.dirname(f.workspace);
  const bin = path.join(cwd, 'bin');
  const git = path.join(bin, 'git');
  if (!fs.existsSync(git)) fs.symlinkSync(executable('git'), git);
  const env = {
    HOME: installation.home, PATH: bin, TZ: 'UTC', LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
  };
  return node([installation.runtime, 'supervise', ...args], { cwd, env }, expected);
}

test('a retained installed copy resumes the same task and preserves its verification and approval history',
  { timeout: 180_000 }, async t => {
    const { current, retained } = installedCopies(t);

    await t.test('a completed task keeps its repair and verification history', t => {
      const f = fixture(t, 'recover', current.runtime);
      const executed = JSON.parse(recover(f, current, f.argv('run', 'codex', [], 20)).stdout);
      assert.equal(executed.state, 'verified');
      assert.equal(executed.repairs, 1);
      assert.equal(executed.restarts, 1);
      const records = path.dirname(f.intake);
      const original = inventory(records, true);
      const trace = f.observe();
      assert.deepEqual(trace.map(row => row.stage), ['work', 'recover', 'verify', 'repair', 'verify']);
      assert.deepEqual(trace.filter(row => row.stage === 'verify').map(row => row.ids), [ids, ids]);
      assert.equal(f.verifications().length, 2);
      const guard = f.record('intake.json');
      assert.equal(guard.task, 'supervisor-integration');
      assert.equal(f.record('supervision.json').runId, guard.runId);

      const inactive = current.payload + '-inactive';
      fs.renameSync(current.payload, inactive);
      try {
        const resumed = JSON.parse(recover(f, retained, f.argv('resume', 'codex', [], 20)).stdout);
        assert.deepEqual(resumed, executed);
        assert.deepEqual(f.observe(), trace);
        assert.deepEqual(inventory(records, true), original);
      } finally {
        fs.renameSync(inactive, current.payload);
      }
    });

    await t.test('a pending approval keeps the same wait and authorizes one action', t => {
      const f = fixture(t, 'normal', current.runtime);
      const pending = JSON.parse(recover(f, current, f.argv('run', 'claude', [], 20, 'needs_input'), 1).stdout);
      assert.equal(pending.reason, 'approval_required');
      assert.equal(pending.repairs, 0);
      const records = path.dirname(f.intake);
      const original = inventory(records, true);
      const guard = f.record('intake.json');
      const journal = f.record('journal.json');
      assert.deepEqual(journal.actions, []);
      assert.equal(journal.waits.length, 1);
      const [wait] = journal.waits;
      assert.equal(wait.id, pending.waitId);
      assert.equal(wait.target.revision, f.head);
      assert.match(wait.target.planSha256, /^[0-9a-f]{64}$/);
      assert.deepEqual(f.observe(), []);
      const denied = recover(f, retained, f.argv('resume', 'claude',
        ['--wait', 'different-wait', '--decision', 'reviewed'], 20), 1);
      assert.deepEqual(JSON.parse(denied.stdout), pending);
      assert.equal(denied.stderr, '');
      assert.deepEqual(f.observe(), []);
      assert.deepEqual(inventory(records, true), original);

      const accepted = f.argv('resume', 'claude', ['--wait', wait.id, '--decision', 'reviewed'], 20);
      const result = JSON.parse(recover(f, retained, accepted).stdout);
      assert.equal(result.state, 'verified');
      assert.equal(result.repairs, pending.repairs);
      assert.deepEqual(f.record('intake.json'), guard);
      const approved = f.record('journal.json');
      assert.equal(approved.guardSha256, journal.guardSha256);
      assert.equal(approved.intake, journal.intake);
      assert.deepEqual(approved.waits, journal.waits);
      assert.deepEqual(approved.actions.map(row => row.kind), ['start', 'verify']);
      assert.deepEqual(approved.actions[0].target, wait.target);
      assert.deepEqual(approved.actions[0].approval, { waitingId: wait.id, decisionId: 'reviewed' });
      assert.equal(approved.actions[1].approval, null);
      const trace = f.observe();
      assert.deepEqual(trace.map(row => row.stage), ['work', 'verify']);
      assert.equal(trace[0].provider, 'claude');
      assert.equal(trace[1].run, approved.actions[1].id);
      assert.deepEqual(trace[1].ids, ids);
      const completed = inventory(records, true);
      assert.deepEqual(JSON.parse(recover(f, retained, accepted).stdout), result);
      assert.deepEqual(inventory(records, true), completed);
      assert.deepEqual(f.observe(), trace);
    });

    await t.test('an unrecognized record format stops the retained installation before writing', t => {
      const f = fixture(t, 'normal', current.runtime);
      const pending = JSON.parse(recover(f, current, f.argv('run', 'codex', [], 20, 'needs_input'), 1).stdout);
      const guard = f.record('intake.json');
      fs.writeFileSync(f.intake, JSON.stringify({ ...guard, format: 'unsupported-schema', schemaVersion: 2 }) + '\n');
      const records = path.dirname(f.intake);
      const original = inventory(records, true);
      for (const args of [
        ['status', '--intake', f.intake],
        f.argv('resume', 'codex', ['--wait', pending.waitId, '--decision', 'reviewed'], 20),
      ]) {
        const blocked = recover(f, retained, args, 64);
        assert.equal(blocked.stdout, '');
        assert.equal(blocked.stderr, diagnostic);
        assert.deepEqual(inventory(records, true), original);
        assert.deepEqual(f.observe(), []);
      }
    });
  });
