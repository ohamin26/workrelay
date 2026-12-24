'use strict';

// Executed exclusively through the temporary provider and validator wrappers.
const assert = require('node:assert/strict');
const fs = require('node:fs');

const [name, ...args] = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
const report = 'report.md';
const observe = event => fs.appendFileSync(process.env.WORKRELAY_LOCAL_TRACE, JSON.stringify(event) + '\n');

assert.equal(process.cwd(), process.env.WORKRELAY_LOCAL_WORKSPACE);
if (name === 'validator') {
  assert.deepEqual(args, []);
  const { revision, planSha256, criteria, run } = JSON.parse(input);
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.match(planSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(criteria.map(item => item.id), ['profile-1', 'report']);
  const correct = fs.readFileSync(report, 'utf8') === 'corrected\n';
  observe({ check: 'independent', run, revision, planSha256, criteria });
  console.log(JSON.stringify(criteria.map(({ id }) => ({
    id, status: id === 'report' && !correct ? 'fail' : 'pass', evidence: 'Read report bytes independently.',
  }))));
} else {
  assert.ok(['codex', 'claude'].includes(name));
  if (name === 'codex') {
    assert.ok(args.includes('exec') && args.includes('--ephemeral') && args.includes('--json'));
    assert.ok(args.includes('sandbox_workspace_write.network_access=false'));
  } else {
    assert.ok(args.includes('--print') && args.includes('--restricted') && args.includes('dontAsk'));
    assert.ok(args.includes('Read,Glob,Grep,Edit,Write'));
  }
  const packet = JSON.parse(input.trimEnd().split('\n').at(-1));
  assert.equal(packet.request, 'Inspect the synthetic report. 한글\n');
  assert.deepEqual(packet.notes.decisions, ['Preserve partial report.']);
  observe({ provider: name, stage: packet.stage, argv: args });
  switch (packet.stage) {
    case 'work':
      fs.writeFileSync(report, 'partial\n');
      process.kill(process.pid, 'SIGTERM');
      break;
    case 'recover':
      assert.equal(fs.readFileSync(report, 'utf8'), 'partial\n');
      break;
    case 'repair':
      assert.deepEqual(packet.failures.map(item => [item.id, item.status, item.evidence]), [
        ['report', 'fail', 'Read report bytes independently.'],
      ]);
      fs.writeFileSync(report, 'corrected\n');
      break;
    default:
      assert.fail(`Unexpected provider stage ${packet.stage}`);
  }
  if (name === 'codex') {
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'WORKRELAY_DONE' } }));
    console.log(JSON.stringify({ type: 'turn.completed' }));
  } else {
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE' }));
  }
}
