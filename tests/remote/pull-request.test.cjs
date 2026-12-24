'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');

const productionPath = path.resolve(__dirname, '../../packages/workrelay/src/github/pull-request.ts');
const helper = buildSync({
  stdin: {
    contents: `
      import { inspectPullRequest } from ${JSON.stringify(productionPath)};
      import { readFileSync, writeFileSync } from 'node:fs';
      const root = process.argv[2];
      const options = JSON.parse(readFileSync(root + '/input.json', 'utf8'));
      const beforePublish = () => writeFileSync(root + '/attempt', 'reserved', { flag: 'wx' });
      try { console.log(JSON.stringify(inspectPullRequest({ ...options, beforePublish }))); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        console.log(JSON.stringify({ status: 'already_reserved' }));
      }
    `,
    resolveDir: path.dirname(productionPath),
  },
  define: { WORKRELAY_BUILD_VERSION: '"fixture"' },
  platform: 'node', target: 'node22', format: 'cjs', bundle: true, write: false
}).outputFiles[0].text;

const fake = `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = process.env.WR_PULL_FIXTURE;
const input = JSON.parse(fs.readFileSync(root + '/input.json'));
const stateFile = root + '/remote.json';
const state = JSON.parse(fs.readFileSync(stateFile));
const args = process.argv.slice(2);
assert.deepEqual(args.splice(0, 3), ['api', '--hostname', 'github.com']);
assert.equal(process.env.GH_PROMPT_DISABLED, '1');
assert.equal(process.env.GH_NO_UPDATE_NOTIFIER, '1');
const post = args[0] === '--method' && args[1] === 'POST';
const repo = 'repos/' + input.target;
const endpoint = args.find(arg => arg.startsWith(repo));
assert.ok(endpoint, args.join(' '));
fs.appendFileSync(root + '/trace.jsonl', JSON.stringify({ post, endpoint }) + '\\n');
const success = value => { console.log(JSON.stringify(value)); };
const fullName = target => ({ full_name: target });
const same = fullName(input.target);
const ref = (branch, sha) => ({ ref: 'refs/heads/' + branch, object: { type: 'commit', sha } });
if (post) {
  assert.equal(endpoint, repo + '/pulls');
  assert.equal(fs.readFileSync(root + '/attempt', 'utf8'), 'reserved');
  assert.deepEqual(JSON.parse(fs.readFileSync(0, 'utf8')), {
    base: input.base, head: input.branch, title: input.publication.title, body: input.publication.body
  });
  const pull = {
    number: 82, html_url: 'https://github.com/' + input.target + '/pull/82', state: 'open', draft: false,
    base: { ref: input.base, repo: same }, head: { ref: input.branch, repo: same, sha: input.revision }
  };
  state.rows.push(pull);
  fs.writeFileSync(stateFile, JSON.stringify(state));
  if (!state.loseResponse) success(state.conflictingNumber ? { ...pull, number: 83 } : pull);
  else { console.error('private marker (HTTP 503)'); process.exitCode = 1; }
} else if (endpoint === repo) {
  if (state.duplicateJson) console.log('{"full_name":"private marker","full_name":"' + input.target + '"}');
  else success({ ...fullName(state.repository ?? input.target), permissions: { push: state.canPush !== false } });
} else if (endpoint === repo + '/pulls') {
  assert.deepEqual(args, [
    '--paginate', '--slurp', '--method', 'GET', endpoint, '-f', 'state=all',
    '-f', 'head=' + input.target.split('/')[0] + ':' + input.branch, '-f', 'per_page=100'
  ]);
  success(state.unpaginated ? state.rows : [state.hidden ? [] : state.rows]);
} else if (endpoint === repo + '/git/ref/heads/' + input.base) {
  success(ref(input.base, 'b'.repeat(40)));
} else if (endpoint === repo + '/git/ref/heads/' + input.branch) {
  if (state.remoteMissing) { console.error('private marker (HTTP 404)'); process.exitCode = 1; }
  else success(ref(input.branch, state.remoteHead ?? input.revision));
} else {
  const number = Number(endpoint.slice((repo + '/pulls/').length));
  const row = state.rows.find(pull => pull.number === number);
  assert.ok(row);
  success({ ...row, ...state.detail });
}
`;

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-pull-request-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(root, 'checkout');
  const bin = path.join(root, 'mock binaries');
  fs.mkdirSync(bin);
  const gh = path.join(bin, 'gh');
  fs.writeFileSync(gh, '#!' + process.execPath + '\n' + fake, { mode: 0o700 });
  const env = {
    PATH: bin + path.delimiter + process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: '', WR_PULL_FIXTURE: root,
  };
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const branch = 'feature/verified';
  const target = 'example-org/example-repo';
  git('init', '-qb', branch, checkout);
  git('-C', checkout, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture');
  git('-C', checkout, 'remote', 'add', 'origin', 'https://github.com/' + target + '.git');
  const revision = git('-C', checkout, 'rev-parse', 'HEAD');
  const entry = path.join(root, 'inspect.cjs');
  fs.writeFileSync(entry, helper);
  const stateFile = path.join(root, 'remote.json');
  const traceFile = path.join(root, 'trace.jsonl');
  const attempt = path.join(root, 'attempt');
  const draft = { title: 'Reviewed title', body: 'Reviewed body.\n' };
  function state(changes = {}) { fs.writeFileSync(stateFile, JSON.stringify({ rows: [], ...changes })); }
  function readState() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
  function request(publication) {
    const input = { target, branch, base: 'main', revision, checkout, task: 'fixture-pr', publication };
    fs.writeFileSync(path.join(root, 'input.json'), JSON.stringify(input));
    const result = spawnSync(process.execPath, [entry, root], { cwd: root, env, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /private marker|Reviewed body/);
    return JSON.parse(result.stdout);
  }
  function trace() {
    return fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8').trim().split('\n').map(JSON.parse) : [];
  }
  function pull(extra = {}) {
    const repo = { full_name: target };
    return {
      number: 42, html_url: 'https://github.com/' + target + '/pull/42', state: 'open', draft: false,
      base: { ref: 'main', repo }, head: { ref: branch, repo, sha: revision }, ...extra
    };
  }
  return { root, checkout, revision, attempt, draft, git, state, readState, request, trace, pull };
}

test('read-only handoff checks refs and exact PR without a publication reservation', t => {
  const f = fixture(t);
  f.state({ rows: [f.pull()] });
  const result = f.request();
  assert.equal(result.status, 'open');
  for (const field of ['prHead', 'verifiedHead', 'localHead', 'remoteHead']) assert.equal(result[field], f.revision);
  assert.ok(f.trace().some(row => row.endpoint.endsWith('/pulls/42')));
  assert.equal(f.trace().filter(row => row.post).length, 0);
  assert.equal(fs.existsSync(f.attempt), false);
});

test('a response lost after POST is reconciled using only reads across invocations', t => {
  const f = fixture(t);
  f.state({ loseResponse: true, hidden: true });
  assert.match(f.request(f.draft).nextAction, /No retry was sent/);
  assert.equal(f.trace().filter(row => row.post).length, 1);
  assert.equal(f.readState().rows.length, 1);
  // Even an explicit publish invocation cannot pass the durable reservation.
  assert.equal(f.request(f.draft).status, 'already_reserved');
  assert.equal(f.request().status, 'no_pr');
  f.state({ rows: f.readState().rows });
  assert.equal(f.request().status, 'open');
  assert.equal(f.trace().filter(row => row.post).length, 1);
});

test('a fork PR with the same branch cannot be handed off as the verified repository', t => {
  const f = fixture(t);
  f.state({ rows: [f.pull({ head: { ...f.pull().head, repo: { full_name: 'fork/example' } } })] });
  const result = f.request();
  assert.equal(result.status, 'no_pr');
  assert.equal(Object.hasOwn(result, 'prUrl'), false);
  assert.equal(f.trace().filter(row => row.post || row.endpoint.endsWith('/pulls/42')).length, 0);
});

test('a fresh publication has one request and a confirmed exact PR', t => {
  const f = fixture(t);
  f.state();
  const result = f.request(f.draft);
  assert.equal(result.status, 'created');
  assert.ok(result.prUrl.endsWith('/pull/82'));
  const calls = f.trace();
  assert.equal(calls.filter(row => row.post).length, 1);
  assert.equal(calls.at(-1).endpoint.endsWith('/pulls/82'), true);
  assert.equal(f.request(f.draft).status, 'open');
  assert.equal(f.trace().filter(row => row.post).length, 1);
});

test('ambiguous, retargeted, draft, closed or moved PRs refuse an open handoff and publication', t => {
  const f = fixture(t);
  const alternate = f.pull().base;
  const matrix = [
    [{ rows: [f.pull(), f.pull({ number: 43 })] }, 'ambiguous'],
    [{ rows: [f.pull({ base: { ...alternate, ref: 'stable' } })] }, 'blocked'],
    [{ rows: [f.pull({ draft: true })] }, 'draft'],
    [{ rows: [f.pull()], detail: { state: 'closed', merged: true } }, 'merged'],
    [{ rows: [f.pull({ state: 'closed', merged: false })] }, 'closed'],
    [{ rows: [f.pull()], detail: { base: { ...alternate, ref: 'stable' } } }, 'blocked'],
    [{ rows: [f.pull()], detail: { head: { ...f.pull().head, sha: '0'.repeat(40) } } }, 'head_changed'],
    [{ rows: [f.pull()], detail: { head: { ...f.pull().head, repo: { full_name: 'fork/example' } } } }, 'blocked'],
    [{ rows: [f.pull()], detail: { html_url: 'https://example.invalid/pull/42' } }, 'blocked'],
  ];
  for (const [state, status] of matrix) {
    f.state(state);
    assert.equal(f.request(f.draft).status, status);
  }
  assert.equal(fs.existsSync(f.attempt), false);
  assert.equal(f.trace().filter(row => row.post).length, 0);
});

test('malformed evidence, missing permissions, mismatched origin or dirty checkout cannot send a mutation', t => {
  const f = fixture(t);
  for (const [state, status] of [
    [{ duplicateJson: true }, 'blocked'], [{ unpaginated: true }, 'blocked'],
    [{ canPush: false }, 'blocked'], [{ remoteMissing: true }, 'remote_head_missing'],
    [{ remoteHead: '0'.repeat(40) }, 'head_changed'],
  ]) {
    f.state(state);
    assert.equal(f.request(f.draft).status, status);
  }
  const previous = f.trace().length;
  f.state();
  f.git('-C', f.checkout, 'remote', 'set-url', '--push', 'origin', 'https://github.com/unrelated/repo');
  assert.equal(f.request(f.draft).status, 'blocked');
  f.git('-C', f.checkout, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example-org/example-repo');
  fs.writeFileSync(path.join(f.checkout, 'dirty'), 'fixture');
  assert.equal(f.request(f.draft).status, 'blocked');
  assert.equal(f.trace().length, previous);
  assert.equal(fs.existsSync(f.attempt), false);
});
