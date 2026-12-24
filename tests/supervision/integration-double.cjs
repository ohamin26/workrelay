'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');

const original = 'Private supervision fixture · 원문 그대로\r\n';
const goodReport = 'The report includes observations.\n';
const evidence = 'The external test validator read the report independently.';
const ids = ['profile-1', 'report', 'scope'];

function main([name, mode, workspace, trace, ...args]) {
  assert.equal(fs.realpathSync(process.cwd()), workspace);
  const report = 'report.md';
  const record = item => fs.appendFileSync(trace, JSON.stringify(item) + '\n', { mode: 0o600 });
  const emit = item => process.stdout.write(JSON.stringify(item) + '\n');
  if (args.length === 1 && args[0] === '--version') {
    record({ stage: 'version', provider: name });
    console.log('Unsupported synthetic fixture client');
    return;
  }
  const raw = fs.readFileSync(0, 'utf8');
  if (name === 'validator') {
    assert.deepEqual(args, []);
    const { run, revision, planSha256, criteria } = JSON.parse(raw);
    assert.match(run, /^[0-9a-f-]{36}$/);
    assert.match(revision, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
    assert.match(planSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(criteria.map(row => row.id), ids);
    record({ stage: 'verify', ids, run, revision, planSha256 });
    if (mode === 'bad-validator') process.exit(66);
    const correct = fs.readFileSync(report, 'utf8') === goodReport;
    emit(ids.map(id => ({ id, status: id === 'report' && !correct ? 'fail' : 'pass', source: 'command', evidence })));
    return;
  }

  const codex = name === 'codex';
  if (codex) {
    assert.ok(args.includes('exec') && args.includes('--ephemeral') && args.includes('--json'));
    assert.ok(args.includes('sandbox_workspace_write.network_access=false'));
  } else {
    assert.equal(name, 'claude');
    assert.ok(args.includes('--restricted') && args.includes('dontAsk'));
    assert.ok(args.includes('Read,Glob,Grep,Edit,Write'));
  }
  const packet = JSON.parse(raw.trimEnd().split('\n').at(-1));
  assert.equal(packet.request, original);
  assert.deepEqual(packet.notes.decisions, ['Keep partial work']);
  assert.deepEqual(packet.criteria.map(row => row.id), ids);
  const session = randomUUID();
  record({ stage: packet.stage, provider: name, pid: process.pid, session });
  if (codex) {
    emit({ type: 'thread.started', thread_id: session });
    emit({ type: 'item.started', item: { type: 'agent_message' } });
  }
  if (mode === 'hang') {
    setInterval(() => {}, 1000);
    return;
  }
  if (mode === 'restart-limit' || (mode === 'recover' && packet.stage === 'work')) {
    if (mode === 'recover') fs.writeFileSync(report, 'Partial fixture report.\n');
    if (!codex) emit({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: session });
    process.kill(process.pid, 'SIGTERM');
    return;
  }
  if (packet.stage === 'recover' && mode === 'recover') {
    assert.equal(fs.readFileSync(report, 'utf8'), 'Partial fixture report.\n');
  }
  if (packet.stage === 'repair') {
    assert.deepEqual(packet.failures.map(failure => [failure.id, failure.status, failure.evidence]),
      [['report', 'fail', evidence]]);
    fs.writeFileSync(report, goodReport);
  }
  const result = mode === 'ask' ? 'WORKRELAY_NEEDS_INPUT' : 'WORKRELAY_DONE';
  if (codex) {
    emit({ type: 'item.completed', item: { type: 'agent_message', text: result } });
    emit({ type: 'turn.completed' });
  } else {
    emit({ type: 'result', subtype: 'success', is_error: false, result, session_id: session, permission_denials: [] });
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { original, goodReport, evidence, ids };
