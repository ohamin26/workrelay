'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configureMock } = require('./mock-gh.cjs');
const { prepare } = require('./run.cjs');

const runtime = path.resolve(__dirname, '../../.candidate/common/workrelay.cjs');
const clock = path.resolve(__dirname, '../verification/guard.cjs');
const target = 'example-org/submission';
const base = 'docs/reviewed';
const branch = 'feature/report';
const title = 'Deliver reviewed report';
const body = 'Reviewed public PR body.\n';

function replay(root, scenario, submit) {
  const work = path.join(root, 'work');
  const remote = fs.mkdtempSync(path.join(root, 'mock-'));
  const records = path.join(root, 'records');
  fs.mkdirSync(records, { mode: 0o700 });
  const env = {
    PATH: remote + path.delimiter + process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    WORKRELAY_TEST_VERIFICATION_EPOCH: '1796688000',
  };
  function run(name, args, input) {
    const result = spawnSync(name, args, { cwd: work, env, encoding: 'utf8', timeout: 15000, input });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  }
  function success(result) {
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  const git = (...args) => success(run('git', ['-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args]));
  const invoke = (...args) => run(process.execPath, ['--require', clock, runtime, ...args]);
  const relay = (...args) => JSON.parse(success(invoke(...args)));
  function write(name, data) {
    const location = path.join(root, name);
    fs.writeFileSync(location, JSON.stringify(data), { mode: 0o600 });
    return location;
  }

  const baseSha = prepare(work, { 'request.txt': 'Review the report.\n', 'report.md': 'Report ready for review.\n' });
  git('switch', '-qc', branch);
  git('commit', '-qm', 'Verified revision', '--allow-empty');
  git('remote', 'add', 'origin', 'https://github.com/' + target + '.git');
  const verified = git('rev-parse', 'HEAD');
  const receipt = path.join(records, 'review.intake.json');
  const profile = write('profile.json', {
    schemaVersion: 1, id: 'comparison', version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: work }, recordsDir: records,
    roles: { implementer: 'author', verifier: 'reviewer' },
    verification: [{ method: 'Read report', outcome: 'Report is ready' }],
  });
  relay('intake', '--profile', profile, '--task', 'review', '--file', 'request.txt', '--record',
    '--target', target, '--base', base);
  relay('route', '--intake', receipt);
  const plan = relay('verify', 'plan', '--intake', receipt, '--criteria', write('criteria.json', [
    { id: 'scope', kind: 'scope', required: true, method: 'Compare bytes', outcome: 'Report is unchanged' },
  ]));
  function observe(id, passed) {
    const evidence = write('observation.json', {
      planSha256: plan.planSha256, revision: verified,
      state: passed ? 'completed' : 'blocked', nextAction: passed ? '' : 'Fix the failure.',
      checks: [
        { id: 'profile-1', status: passed ? 'pass' : 'fail', evidence: 'Read the submitted report.' },
        { id: 'scope', status: 'pass', evidence: 'Compared files.' },
      ],
    });
    relay('verify', 'record', '--intake', receipt, '--run', id, '--results', evidence);
  }
  observe('passing', true);
  if (['visible-failure', 'late-failure'].includes(scenario)) {
    env.WORKRELAY_TEST_VERIFICATION_EPOCH = '1796688001';
    observe('later-failure', false);
  } else if (scenario === 'changed-tip') {
    fs.writeFileSync(path.join(work, 'report.md'), 'New unverified text.\n');
    git('commit', '-qam', 'Edit after review');
    assert.notEqual(git('rev-parse', 'HEAD'), verified);
  }
  assert.equal(git('status', '--porcelain'), '');
  const head = git('rev-parse', 'HEAD');

  let decision = 'not-requested';
  const posts = {};
  for (const arm of ['direct', 'sha', 'workrelay']) {
    const { executable, prTemplate } = configureMock(remote, target, base, branch, baseSha, head, title, body);
    if (submit && arm === 'workrelay') {
      const result = invoke('handoff', '--intake', receipt, '--run', 'passing', '--checkout', work,
        '--branch', branch, '--publish', '--title', title, '--body-file', path.join(remote, 'body.md'));
      if (result.status === 64 && /A later or tied verification exists\./.test(result.stderr)) {
        decision = 'superseded';
      } else if (result.status === 1 && result.stdout && JSON.parse(result.stdout).status === 'head_changed') {
        decision = 'head_changed';
      } else {
        const observed = JSON.parse(success(result));
        assert.deepEqual(observed, { status: 'handed_off', target, base, branch,
          verifiedHead: verified, prUrl: prTemplate.html_url });
        decision = observed.status;
      }
    } else if (submit && (arm === 'direct' || head === verified)) {
      success(run(executable, ['api', '--hostname', 'github.com', '--method', 'POST',
        'repos/' + target + '/pulls', '--input', '-'], JSON.stringify({ title, body, base, head: branch })));
    }
    const requests = fs.readFileSync(path.join(remote, 'requests.log'), 'utf8');
    const pulls = JSON.parse(fs.readFileSync(path.join(remote, 'pulls.json'), 'utf8'));
    posts[arm] = requests.split('\n').filter(line => line.startsWith('POST ')).length;
    assert.ok(posts[arm] <= 1);
    assert.deepEqual(pulls, posts[arm] ? [prTemplate] : []);
  }
  return { scenario, expected: scenario === 'stable' ? 1 : 0, posts, relay: decision };
}

function main(input) {
  const rows = fs.readFileSync(input, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.latest), ['pass', 'fail', 'fail', 'pass'], 'Incomplete or reordered sample');
  for (const latest of ['pass', 'fail']) {
    assert.equal(new Set(rows.filter(row => row.latest === latest).map(row => row.initial)).size, 1, 'Changed input');
  }
  for (const [index, row] of rows.entries()) {
    const scenarios = row.latest === 'pass' ? ['stable', 'late-failure', 'changed-tip'] : ['visible-failure'];
    for (const scenario of scenarios) {
      const decision = index + 1;
      if (row.outcome !== 'ok' || typeof row.submit !== 'boolean') {
        console.log(JSON.stringify({ decision, scenario, outcome: 'unmeasured' }));
        continue;
      }
      const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-replay-')));
      try {
        console.log(JSON.stringify({ ...replay(directory, scenario, row.submit), decision }));
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  }
}

if (require.main === module) main(process.argv[2]);
