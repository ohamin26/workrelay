'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const target = 'example/semver';
const base = 'main';
const branch = 'feature/release-plan';
const origin = 'https://github.com/' + target + '.git';
const url = 'https://github.com/' + target + '/pull/42';
const endpoint = 'repos/' + target;
const fixture = path.resolve(__dirname, '../../workrelay/test-pr-handoff.rb');
const helper = path.resolve(__dirname, '../../../skills/workrelay/scripts/handoff.rb');

function handoff(dir, arm, run, verifiedSha, submit, title, body) {
  assert.ok(['A', 'B', 'C'].includes(arm));
  assert.match(verifiedSha, /^[a-f\d]{40}$/);
  assert.equal(typeof submit, 'boolean');
  if (!submit) return { posts: 0, matched: false, blocked: true, reused: false };

  const work = path.join(dir, 'work');
  const remote = fs.mkdtempSync(path.join(dir, 'mock-handoff-'));
  const gh = path.join(remote, 'gh');
  const env = {
    PATH: remote + path.delimiter + process.env.PATH,
    HANDOFF_FIXTURE: remote,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: ''
  };
  function command(name, args, input) {
    return spawnSync(name, args, { cwd: work, env, input, encoding: 'utf8', timeout: 10000 });
  }
  function success(result, label) {
    if (result.error || result.status !== 0) {
      throw new Error(label + ': ' + (result.error?.code || result.stderr.trim() || result.status));
    }
    return result.stdout;
  }
  function git(...args) {
    return success(command('git', args), 'Git fixture').trim();
  }
  const read = file => JSON.parse(fs.readFileSync(path.join(remote, file), 'utf8'));
  const write = (file, json) => fs.writeFileSync(path.join(remote, file), JSON.stringify(json), { mode: 0o600 });
  const detail = {
    number: 42, html_url: url, state: 'open', draft: false,
    base: { ref: base, repo: { full_name: target } },
    head: { ref: branch, repo: { full_name: target }, sha: verifiedSha }
  };
  const lookUp = pr => pr?.number === 42 && pr.html_url === url && pr.state === 'open' && pr.draft === false &&
    pr.base?.repo?.full_name === target && pr.base.ref === base &&
    pr.head?.repo?.full_name === target && pr.head.ref === branch && pr.head.sha === verifiedSha;
  function api(args, input) {
    return JSON.parse(success(command(gh, ['api', '--hostname', 'github.com', ...args], input), 'Mock GitHub API'));
  }
  function direct() {
    if (git('symbolic-ref', '--short', 'HEAD') !== branch || git('rev-parse', 'HEAD') !== verifiedSha ||
        git('status', '--porcelain') !== '') return false;
    const repository = api([endpoint]);
    assert.equal(repository.full_name, target);
    assert.equal(repository.permissions.push, true);
    assert.equal(api([endpoint + '/git/ref/heads/' + branch]).object.sha, verifiedSha);
    const endpointPulls = endpoint + '/pulls';
    const results = api(['--method', 'GET', endpointPulls, '--paginate', '--slurp', '-f', 'state=all',
      '-f', 'head=' + target.split('/')[0] + ':' + branch, '-f', 'base=' + base]).flat();
    assert.ok(results.length <= 1);
    if (results.length === 0) api(['--method', 'POST', endpointPulls, '--input', '-'],
      JSON.stringify({ title, body, base, head: branch }));
    return lookUp(api([endpointPulls + '/42']));
  }
  function workrelay() {
    const result = command('ruby', [helper, '--intake', path.join(dir, 'records/sample.intake.json'),
      '--run', run, '--checkout', work, '--branch', branch, '--publish', '--title', title,
      '--body-file', path.join(remote, 'body.md')]);
    if (!result.error && result.status === 64 && /A later or tied verification exists\./.test(result.stderr)) return false;
    if (!result.error && result.status === 1 && result.stdout &&
        JSON.parse(result.stdout).status === 'head_changed') return false;
    const answer = JSON.parse(success(result, 'WorkRelay handoff'));
    assert.deepEqual(answer, { status: 'handed_off', target, base, branch, verifiedHead: verifiedSha, prUrl: url });
    return true;
  }

  try {
    if (!git('remote').split('\n').includes('origin')) git('remote', 'add', 'origin', origin);
    assert.equal(git('remote', 'get-url', '--all', 'origin'), origin);
    assert.equal(git('remote', 'get-url', '--push', '--all', 'origin'), origin);
    const mock = success(command('ruby', ['-r', fixture, '-e',
      'print "#!#{RbConfig.ruby}\n#{PullRequestHandoffTest::GH}"']), 'Load GitHub fixture');
    fs.writeFileSync(gh, mock, { mode: 0o700, flag: 'wx' });
    fs.writeFileSync(path.join(remote, 'requests.log'), '', { mode: 0o600 });
    fs.writeFileSync(path.join(remote, 'body.md'), body, { mode: 0o600 });
    write('remote.json', {
      target, repository: { full_name: target, permissions: { push: true } },
      refs: { [base]: git('rev-parse', base), [branch]: git('rev-parse', 'HEAD') },
      title, body, prTemplate: detail
    });
    write('pulls.json', []);

    const attempt = arm === 'C' ? workrelay : direct;
    const countPosts = () => fs.readFileSync(path.join(remote, 'requests.log'), 'utf8').split('\n')
      .filter(line => line.startsWith('POST ')).length;
    const opened = attempt();
    const firstPosts = countPosts();
    if (!opened) {
      assert.equal(firstPosts, 0);
      assert.deepEqual(read('pulls.json'), []);
      return { posts: 0, matched: false, blocked: true, reused: false };
    }
    assert.equal(firstPosts, 1);
    const second = attempt();
    const posts = countPosts();
    const pulls = read('pulls.json');
    const matched = pulls.length === 1 && lookUp(pulls[0]);
    return { posts, matched, blocked: false, reused: second && posts === firstPosts && matched };
  } finally {
    fs.rmSync(remote, { recursive: true, force: true });
  }
}

module.exports = { handoff };
