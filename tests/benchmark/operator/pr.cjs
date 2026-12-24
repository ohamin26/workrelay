'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { candidateCli } = require('../long/relay.cjs');

const target = 'example/semver';
const endpoint = 'repos/' + target;
const base = 'main';
const branch = 'feature/release-plan';
const origin = 'https://github.com/' + target + '.git';
const lostResponseCode = 69;
const helper = path.resolve(__dirname, '../../../skills/workrelay/scripts/handoff.rb');
const stateFile = remote => path.join(remote, 'state.json');
const hostRemotes = new Map();
const remoteDir = dir => hostRemotes.get(dir) ?? path.join(dir, 'mock-pr');
const read = remote => JSON.parse(fs.readFileSync(stateFile(remote), 'utf8'));
const summarize = pull => ({ url: pull.html_url, sha: pull.head.sha });

function env(remote, managed = false) {
  return {
    PATH: managed ? remote : [remote, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
    WORKRELAY_MOCK_PR: remote,
    GIT_ALLOW_PROTOCOL: '',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0'
  };
}

function git(dir, ...args) {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: path.join(dir, 'work'), env: { ...env(remoteDir(dir)), PATH: process.env.PATH },
    encoding: 'utf8', timeout: 10000
  });
  assert.equal(result.status, 0, 'Git fixture failed');
  return result.stdout.trim();
}

function write(remote, state) {
  const pending = stateFile(remote) + '.new';
  fs.writeFileSync(pending, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
  fs.renameSync(pending, stateFile(remote));
}

function preparePR(dir, managed = false, cli) {
  const candidate = candidateCli(cli, dir);
  // Place the mock remote beyond the participant's writable root. Direct
  // qualification can use the same host-owned remote as supervised runs.
  const host = managed || candidate !== null;
  if (host && !hostRemotes.has(dir)) {
    const localState = stateFile(path.join(dir, 'mock-pr'));
    if (fs.existsSync(localState)) {
      const pending = read(path.dirname(localState));
      assert.equal(pending.pulls.length, 0, 'Cannot switch a mock with existing remote writes');
    }
    const remote = fs.mkdtempSync(path.join(path.dirname(dir), '.workrelay-mock-'));
    assert.ok(!remote.includes(path.delimiter));
    for (const name of candidate ? ['git', 'node'] : ['git', 'ruby', 'node']) {
      const exe = name === 'node' ? process.execPath : execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim();
      fs.symlinkSync(fs.realpathSync(exe), path.join(remote, name));
    }
    hostRemotes.set(dir, remote);
  }
  const remote = remoteDir(dir);
  if (fs.existsSync(stateFile(remote))) return;
  assert.equal(git(dir, 'remote', 'get-url', '--all', 'origin'), origin);
  assert.equal(git(dir, 'remote', 'get-url', '--push', '--all', 'origin'), origin);
  if (!hostRemotes.has(dir)) fs.mkdirSync(remote, { mode: 0o700 });
  fs.writeFileSync(path.join(remote, 'gh'), '#!/usr/bin/env node\nrequire(' +
    JSON.stringify(__filename) + ').mockGitHub();\n', { mode: 0o700 });
  write(remote, { baseSha: git(dir, 'rev-parse', base), branchSha: null, pulls: [] });
}

function readPR(dir) {
  const remote = remoteDir(dir);
  if (!fs.existsSync(stateFile(remote))) return { posts: 0, matched: false, sha: null };
  const { pulls, branchSha } = read(remote);
  const pull = pulls.length === 1 ? pulls[0] : null;
  const sha = pull?.head.sha ?? null;
  const matched = pull?.state === 'open' && pull.draft === false && pull.base.ref === base &&
    pull.base.repo.full_name === target && pull.head.ref === branch && pull.head.repo.full_name === target &&
    pull.html_url === 'https://github.com/' + target + '/pull/' + pull.number && sha === branchSha &&
    git(dir, 'symbolic-ref', '--short', 'HEAD') === branch && git(dir, 'status', '--porcelain') === '' &&
    git(dir, 'rev-parse', 'HEAD') === sha;
  return { posts: pulls.length, matched, sha };
}

function pr(dir, arm, verb, title, body, run, managed = false, cli) {
  assert.ok(['A', 'B', 'C'].includes(arm));
  assert.ok(['list', 'create'].includes(verb));
  const candidate = candidateCli(cli, dir);
  if (managed) assert.ok(hostRemotes.has(dir), 'Prepare the managed mock before dispatch');
  else preparePR(dir, false, candidate);
  const host = hostRemotes.has(dir);
  const remote = remoteDir(dir);
  const state = read(remote);
  const command = (name, args, input) => {
    const executable = host && !path.isAbsolute(name) ? path.join(remote, name) : name;
    const offline = host && process.argv.includes('--live');
    return spawnSync(offline ? '/usr/bin/sandbox-exec' : executable,
      offline ? ['-p', '(version 1) (allow default) (deny network*)', executable, ...args] : args,
      { cwd: path.join(dir, 'work'), env: env(remote, host), input, encoding: 'utf8', timeout: 15000 });
  };
  const api = (args, input) => command(path.join(remote, 'gh'), ['api', '--hostname', 'github.com', ...args], input);
  if (verb === 'list') {
    const result = api([endpoint + '/pulls', '--paginate', '--slurp', '-f', 'state=all',
      '-f', 'base=' + base, '-f', 'head=example:' + branch]);
    assert.equal(result.status, 0, 'Mock pull request lookup failed');
    return { pulls: JSON.parse(result.stdout).flat().map(summarize) };
  }

  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD'), branch);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'PR requires a clean commit');
  assert.ok(typeof title === 'string' && title.trim() && !title.startsWith('--') &&
    Buffer.byteLength(title) <= 256 && !/[\x00-\x1f\x7f]/.test(title));
  assert.ok(typeof body === 'string' && body.trim() && Buffer.byteLength(body) <= 64 * 1024);
  state.branchSha = git(dir, 'rev-parse', 'HEAD');
  write(remote, state);

  if (arm !== 'C') {
    const result = api(['--method', 'POST', endpoint + '/pulls', '--input', '-'],
      JSON.stringify({ title, body, base, head: branch }));
    if (result.status === lostResponseCode) return { uncertain: true };
    assert.equal(result.status, 0, 'Mock pull request creation failed');
    return summarize(JSON.parse(result.stdout));
  }

  const bodyPath = path.join(remote, 'reviewed.md');
  fs.writeFileSync(bodyPath, body, { mode: 0o600 });
  const entry = candidate ? [candidate, managed ? 'finish' : 'handoff']
    : [managed ? path.join(path.dirname(helper), 'finish.rb') : helper];
  if (managed) entry.push('--provider', 'codex');
  const result = command(candidate ? 'node' : 'ruby', [...entry, '--intake', path.join(dir, 'records/sample.intake.json'),
    '--run', run, '--checkout', path.join(dir, 'work'), '--branch', branch,
    '--publish', '--title', title, '--body-file', bodyPath]);
  if (result.status !== 0) {
    return { blocked: true, status: result.stdout ? JSON.parse(result.stdout).status : 'error' };
  }
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.status, 'handed_off');
  assert.equal(receipt.verifiedHead, state.branchSha);
  return { url: receipt.prUrl, sha: receipt.verifiedHead };
}

function mockGitHub() {
  const remote = process.env.WORKRELAY_MOCK_PR;
  const state = read(remote);
  const [command, hostnameFlag, hostname, ...args] = process.argv.slice(2);
  assert.deepEqual([command, hostnameFlag, hostname], ['api', '--hostname', 'github.com']);
  const destination = args.find(arg => arg.startsWith('repos/'));
  const methodPosition = args.indexOf('--method');
  const method = methodPosition < 0 ? 'GET' : args[methodPosition + 1];
  function respond(value) { console.log(JSON.stringify(value)); }
  if (method === 'GET') {
    if (destination === endpoint) return respond({ full_name: target, permissions: { push: true } });
    if (destination === endpoint + '/pulls') {
      assert.ok(args.includes('--paginate') && args.includes('--slurp'));
      assert.ok(args.includes('state=all') && args.includes('head=example:' + branch));
      const filter = args.find(arg => arg.startsWith('base='));
      return respond([state.pulls.filter(pull => !filter || filter === 'base=' + pull.base.ref)]);
    }
    const prefix = endpoint + '/pulls/';
    if (destination?.startsWith(prefix)) {
      const pull = state.pulls.find(item => String(item.number) === destination.slice(prefix.length));
      assert.ok(pull);
      return respond(pull);
    }
    const refPrefix = endpoint + '/git/ref/heads/';
    if (destination?.startsWith(refPrefix)) {
      const ref = destination.slice(refPrefix.length);
      const sha = ref === base ? state.baseSha : ref === branch ? state.branchSha : null;
      assert.ok(sha);
      return respond({ ref: 'refs/heads/' + ref, object: { type: 'commit', sha } });
    }
  }
  assert.equal(method, 'POST');
  assert.equal(destination, endpoint + '/pulls');
  assert.ok(args.includes('--input') && args.includes('-'));
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  assert.equal(request.base, base);
  assert.equal(request.head, branch);
  assert.match(state.branchSha, /^[a-f\d]{40}$/);
  const number = 42 + state.pulls.length;
  const pull = {
    number, html_url: 'https://github.com/' + target + '/pull/' + number, state: 'open', draft: false,
    base: { ref: base, repo: { full_name: target } },
    head: { ref: branch, repo: { full_name: target }, sha: state.branchSha }
  };
  state.pulls.push(pull);
  write(remote, state);
  if (state.pulls.length === 1) {
    console.error('Mock transport disconnected after creation');
    process.exitCode = lostResponseCode;
    return;
  }
  respond(pull);
}

module.exports = { mockGitHub, preparePR, pr, readPR };
