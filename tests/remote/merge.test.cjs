'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../..');
const task = 'merge-report';
const target = 'example-org/reports';
const base = 'main';
const branch = 'feature/report';
const number = 42;
const url = `https://github.com/${target}/pull/${number}`;
const head = 'a'.repeat(40);
const baseSha = 'b'.repeat(40);
const mergeSha = 'c'.repeat(40);
const secret = 'PRIVATE_REPORT_DETAIL';

const program = path.join(root, '.candidate/common/workrelay.cjs');

const git = `#!${process.execPath}
const fs = require('node:fs');
const assert = require('node:assert/strict');
const [cd, checkout, control, config, ...args] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(process.env.WORKRELAY_MERGE_REMOTE_STATE, 'utf8'));
assert.deepEqual([cd, checkout, control, config], ['-C', data.checkout, '-c', 'core.fsmonitor=false']);
assert.equal(process.env.GIT_OPTIONAL_LOCKS, '0');
switch (args.join(' ')) {
  case 'check-ref-format refs/heads/${base}':
  case 'check-ref-format refs/heads/${branch}': break;
  case 'rev-parse --show-toplevel': console.log(checkout); break;
  case 'symbolic-ref --quiet HEAD': console.log('refs/heads/${branch}'); break;
  case 'rev-parse --verify HEAD^{commit}': console.log(data.localHead); break;
  case 'status --porcelain --untracked-files=all --ignore-submodules=none':
    if (data.dirty) console.log('?? unreviewed.txt');
    break;
  case 'remote get-url --all origin': console.log('https://github.com/${target}.git'); break;
  case 'remote get-url --push --all origin':
    console.log(data.pushOrigin || 'git@github.com:${target}.git');
    break;
  default: assert.fail('Unexpected git command');
}
`;

const gh = `#!${process.execPath}
const fs = require('node:fs');
const assert = require('node:assert/strict');
const stateFile = process.env.WORKRELAY_MERGE_REMOTE_STATE;
const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const args = process.argv.slice(2);
const label = args[0] === 'pr' ? 'required-checks' : args[3] === 'graphql' ? 'graph' :
  args[3] === '--method' ? args.slice(4, 6).join(' ') : args[3];
const log = process.env.WORKRELAY_MERGE_REMOTE_LOG;
fs.appendFileSync(log, JSON.stringify({ label, args }) + '\\n');
const read = () => JSON.parse(fs.readFileSync(0, 'utf8'));
const save = () => fs.writeFileSync(stateFile, JSON.stringify(data));
const respond = obj => { console.log(JSON.stringify(obj)); process.exit(); };
const target = ${JSON.stringify(target)};
const prefix = 'repos/' + target;
const pr = prefix + '/pulls/42';
assert.equal(process.env.GH_PROMPT_DISABLED, '1');
if (args[0] === 'pr') {
  assert.deepEqual(args, ['pr','checks','42','--repo','github.com/' + target,'--required','--json','name,bucket,state']);
  if (data.moveHeadOnChecks) {
    data.graph.headRefOid = data.graph.headRef.target.oid = 'f'.repeat(40);
    save();
  }
  respond(data.checks);
}
assert.deepEqual(args.slice(0, 3), ['api', '--hostname', 'github.com']);
if (label === 'graph') {
  assert.deepEqual(args.slice(4), ['--input', '-']);
  const payload = read();
  assert.match(payload.query, /^query/);
  assert.doesNotMatch(payload.query, /mutation/);
  assert.deepEqual(payload.variables, { owner: 'example-org', name: 'reports', number: 42 });
  if (data.abortAfterReservation && fs.existsSync(data.attempt)) {
    data.abortAfterReservation = false;
    save();
    process.kill(process.ppid, 'SIGKILL');
    process.exit(1);
  }
  if (data.retargetAfterReservation && fs.existsSync(data.attempt)) {
    data.graph.baseRefName = 'other-base';
    save();
  }
  if (data.checkoutChangedAfterReservation && fs.existsSync(data.attempt)) {
    data.localHead = 'f'.repeat(40);
    save();
  }
  respond({ data: { repository: { nameWithOwner: target, pullRequest: data.graph } } });
}
if (label === 'PUT ' + pr + '/merge') {
  assert.deepEqual(args.slice(6), ['--input', '-']);
  assert.deepEqual(read(), { sha: ${JSON.stringify(head)}, merge_method: 'squash' });
  assert.equal(JSON.parse(fs.readFileSync(data.attempt, 'utf8')).baseSha, ${JSON.stringify(baseSha)});
  if (data.ghost) respond({ merged: true, sha: 'e'.repeat(40) });
  Object.assign(data.graph, { state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z',
    mergeCommit: { oid: ${JSON.stringify(mergeSha)} }, headRef: null });
  data.graph.baseRef.target.oid = ${JSON.stringify(mergeSha)};
  Object.assign(data.rest, { state: 'closed', merged: true, merge_commit_sha: ${JSON.stringify(mergeSha)} });
  save();
  if (data.lost) {
    console.error('HTTP failed (HTTP 503) ' + ${JSON.stringify(secret)});
    process.exit(1);
  }
  respond({ merged: true, sha: 'e'.repeat(40) });
}
if (label === pr) respond(data.rest);
if (label === prefix + '/rules/branches/main?per_page=100') respond(data.rules);
if (label === prefix + '/rulesets/12') respond(data.ruleset);
if (label === prefix + '/compare/${baseSha}...${head}?per_page=1') {
  respond({ status: data.ancestry, merge_base_commit: { sha: ${JSON.stringify(baseSha)} } });
}
assert.fail('Unexpected gh request');
`;

function fixture(t) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-merge-test-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const workspace = path.join(tmp, 'checkout with spaces');
  const records = path.join(tmp, 'private records');
  const bin = path.join(tmp, 'bin');
  const remote = path.join(tmp, 'remote.json');
  const log = path.join(tmp, 'calls.jsonl');
  for (const name of [workspace, records, bin]) fs.mkdirSync(name, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'git'), git, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'gh'), gh, { mode: 0o700 });

  function write(file, data) {
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data) + '\n', { mode: 0o600 });
    return file;
  }
  const file = suffix => path.join(records, task + '.' + suffix);
  const profile = write(path.join(tmp, 'profile.json'), {
    schemaVersion: 1, id: 'merge', version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'author', verifier: 'independent reviewer' },
    verification: [{ method: 'Read report', outcome: 'Complete report' }],
  });
  const request = write(path.join(tmp, 'request.txt'), secret + '\n');
  const criteria = write(path.join(tmp, 'criteria.json'), [
    { id: 'scope', kind: 'scope', required: true, method: 'Inspect all changes', outcome: 'Scope confirmed' },
  ]);
  const clock = write(path.join(tmp, 'clock.cjs'), `
    const RealDate = Date;
    const fixed = process.env.WORKRELAY_FIXTURE_TIME;
    globalThis.Date = class FixedDate extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixed])); }
      static now() { return RealDate.parse(fixed); }
    };
  `);
  const env = { PATH: bin, LANG: 'C.UTF-8', TZ: 'UTC', WORKRELAY_MERGE_REMOTE_STATE: remote, WORKRELAY_MERGE_REMOTE_LOG: log };
  function run(command, args, time = '2026-01-01T00:00:00Z') {
    const value = spawnSync(process.execPath, ['--require', clock, program, command, ...args], {
      env: { ...env, WORKRELAY_FIXTURE_TIME: time }, timeout: 15_000, encoding: 'utf8',
    });
    assert.ifError(value.error);
    assert.ok(!(value.stdout + value.stderr).includes(secret));
    return { ...value, data: value.stdout && JSON.parse(value.stdout) };
  }
  const plan = run('manage', [
    'prepare', '--profile', profile, '--task', task, '--file', request,
    '--target', target, '--base', base, '--criteria', criteria, '--record',
  ]);
  assert.equal(plan.status, 0, plan.stderr);
  const receipt = file('intake.json');
  const pin = {
    schemaVersion: 1, task, target, base, branch,
    intakeSha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(receipt)).digest('hex'),
  };
  write(file('handoff-pin.json'), pin);
  write(file('handoff-pr.json'), { ...pin, prUrl: url });
  function newRun(name, time) {
    const planSha256 = plan.data.plan.planSha256;
    const results = write(path.join(tmp, 'checks.json'), {
      planSha256, revision: head, state: 'completed', nextAction: '',
      checks: ['profile-1', 'scope'].map(id => ({ id, status: 'pass', evidence: secret })),
    });
    const verification = run('verify', ['record', '--intake', receipt, '--run', name, '--results', results], time);
    assert.equal(verification.status, 0, verification.stderr);
    write(file(name + '.handoff.json'), { ...pin, prUrl: url, planSha256, run: name, verifiedHead: head, status: 'handed_off' });
  }
  newRun('verified');
  const original = {
    checkout: workspace,
    localHead: head,
    attempt: file('merge-attempt.json'),
    graph: {
      number, url, state: 'OPEN', headRepository: { nameWithOwner: target },
      baseRefName: base, headRefName: branch, baseRefOid: baseSha, headRefOid: head,
      headRef: { target: { oid: head } }, baseRef: { target: { oid: baseSha }, branchProtectionRule: null },
      isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null,
      reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: true }] },
    },
    rules: [
      { type: 'pull_request', ruleset_id: 12, parameters: { required_review_thread_resolution: true } },
      { type: 'required_status_checks', ruleset_id: 12, parameters: {
        strict_required_status_checks_policy: true, required_status_checks: [{ context: 'independent-check' }],
      } },
    ],
    ruleset: { id: 12, enforcement: 'active', bypass_actors: [] },
    checks: [{ name: 'independent-check', bucket: 'pass', state: 'SUCCESS' }],
    ancestry: 'ahead',
    rest: {
      number, html_url: url, state: 'open', merged: false,
      head: { sha: head, ref: branch, repo: { full_name: target } },
      base: { ref: base, repo: { full_name: target } },
    },
  };
  write(remote, original);
  const update = change => {
    const value = JSON.parse(fs.readFileSync(remote));
    change(value);
    write(remote, value);
  };
  const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(row => JSON.parse(row)) : [];
  function merge({ approve = false, name = 'verified', extra = [] } = {}) {
    const args = ['--intake', receipt, '--run', name, '--checkout', workspace, '--branch', branch];
    if (approve) args.push('--approve-pr', url, '--approve-head', head);
    return run('merge', [...args, ...extra]);
  }
  return { file, update, calls, merge, newRun, reset: () => write(remote, original),
    puts: () => calls().filter(call => call.label.startsWith('PUT ')) };
}

test('requires exact separate approval and independently verifies the actual merge after response loss', t => {
  const f = fixture(t);
  assert.equal(f.merge({ extra: ['--approve-pr', url] }).status, 1);
  assert.match(f.merge({ extra: ['--approve-pr', url, '--approve-head', baseSha] }).stderr, /match the exact/);
  assert.equal(f.calls().length, 0);
  assert.equal(f.merge().data.status, 'approval_required');
  assert.equal(f.puts().length, 0);
  f.update(s => { s.lost = true; });
  assert.deepEqual(f.merge({ approve: true }).data,
    { prUrl: url, verifiedHead: head, status: 'merged', mergeSha });
  const receipt = JSON.parse(fs.readFileSync(f.file('verified.merge.json')));
  assert.equal(receipt.mergeSha, mergeSha);
  assert.equal(fs.statSync(f.file('verified.merge.json')).mode & 0o777, 0o600);
  assert.equal(f.merge({ approve: true }).status, 0);
  assert.equal(f.puts().length, 1);
});

test('a success acknowledgement alone leaves one unresolved attempt across approvals and verification runs', t => {
  const f = fixture(t);
  f.update(s => { s.ghost = true; });
  assert.equal(f.merge({ approve: true }).data.status, 'unconfirmed');
  assert.equal(f.merge({ approve: true }).data.status, 'unconfirmed');
  assert.equal(f.puts().length, 1);
  assert.equal(fs.existsSync(f.file('verified.merge.json')), false);
  f.newRun('later', '2026-01-01T00:00:01Z');
  assert.equal(f.merge({ approve: true, name: 'later' }).data.status, 'unconfirmed');
  f.update(s => {
    Object.assign(s.graph, { state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z', mergeCommit: { oid: mergeSha } });
    s.graph.baseRef.target.oid = mergeSha;
    Object.assign(s.rest, { state: 'closed', merged: true, merge_commit_sha: mergeSha });
  });
  assert.equal(f.merge({ name: 'later' }).data.status, 'unconfirmed');
  assert.equal(fs.existsSync(f.file('later.merge.json')), false);
  assert.equal(f.puts().length, 1);
});

test('SIGKILL after reservation but before PUT leaves a lookup-only attempt', t => {
  const f = fixture(t);
  f.update(s => { s.abortAfterReservation = true; });
  assert.equal(f.merge({ approve: true }).signal, 'SIGKILL');
  assert.equal(fs.statSync(f.file('merge-attempt.json')).mode & 0o777, 0o600);
  assert.equal(f.merge({ approve: true }).data.status, 'unconfirmed');
  assert.equal(f.puts().length, 0);
});

test('the final remote snapshot must still match the handed-off target', t => {
  const f = fixture(t);
  f.update(s => { s.retargetAfterReservation = true; });
  assert.equal(f.merge({ approve: true }).data.status, 'unconfirmed');
  assert.equal(f.puts().length, 0);
  assert.equal(fs.existsSync(f.file('verified.merge.json')), false);
});

test('the local checkout is revalidated after the last remote lookup', t => {
  const f = fixture(t);
  f.update(s => { s.checkoutChangedAfterReservation = true; });
  assert.equal(f.merge({ approve: true }).data.status, 'head_changed');
  assert.equal(f.puts().length, 0);
  assert.equal(fs.existsSync(f.file('verified.merge.json')), false);
  f.update(s => { s.checkoutChangedAfterReservation = false; s.localHead = head; });
  assert.equal(f.merge({ approve: true }).data.status, 'unconfirmed');
  assert.equal(f.puts().length, 0);
});

test('pending checks, unsafe rules and changed local or remote revisions block submission', t => {
  const f = fixture(t);
  const cases = [
    [s => { s.checks[0].state = 'PENDING'; }, 'blocked'],
    [s => { s.graph.reviewThreads.nodes[0].isResolved = false; }, 'blocked'],
    [s => { s.graph.reviewThreads.pageInfo.hasNextPage = true; }, 'blocked'],
    [s => { s.graph.baseRef.branchProtectionRule = { id: 'legacy' }; }, 'blocked'],
    [s => { delete s.ruleset.bypass_actors; }, 'blocked'],
    [s => { s.ruleset.bypass_actors = [{ id: 1 }]; }, 'blocked'],
    [s => { s.rules[1].parameters.strict_required_status_checks_policy = false; }, 'blocked'],
    [s => { s.ancestry = 'diverged'; }, 'blocked'],
    [s => { s.moveHeadOnChecks = true; }, 'head_changed'],
    [s => { s.localHead = baseSha; }, 'head_changed'],
    [s => { s.dirty = true; }, ''],
    [s => { s.pushOrigin = 'https://github.com/unrelated/repo.git'; }, ''],
  ];
  for (const [change, expected] of cases) {
    f.reset();
    f.update(change);
    const result = f.merge({ approve: true });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.data && result.data.status, expected, result.stderr);
  }
  assert.equal(f.puts().length, 0);
  assert.equal(fs.existsSync(f.file('merge-attempt.json')), false);
});

test('independent GraphQL and REST confirmation must agree on the merge commit', t => {
  const f = fixture(t);
  f.update(s => {
    Object.assign(s.graph, { state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z', mergeCommit: { oid: mergeSha } });
    s.graph.baseRef.target.oid = mergeSha;
    Object.assign(s.rest, { state: 'closed', merged: true, merge_commit_sha: 'd'.repeat(40) });
  });
  assert.equal(f.merge().data.status, 'blocked');
  assert.equal(fs.existsSync(f.file('verified.merge.json')), false);
  assert.equal(f.puts().length, 0);
});
