'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const file = process.env.QUALIFICATION_REMOTE;
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const repo = 'repos/' + s.target;
const pulls = repo + '/pulls';
const detail = pulls + '/42';
const result = value => console.log(JSON.stringify(value));
const input = () => JSON.parse(fs.readFileSync(0, 'utf8'));
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const log = value => fs.appendFileSync(process.env.QUALIFICATION_CALLS, value + '\n');
const committed = s.mode === 'merged' && !s.hideMerge;
const known = s.mode !== 'missing';
const ref = (name, sha) => ({ ref: 'refs/heads/' + name, object: { type: 'commit', sha } });
const pull = () => ({
  number: 42, html_url: s.prUrl, state: committed ? 'closed' : 'open',
  draft: false, merged: committed, merge_commit_sha: committed ? s.mergeSha : null,
  base: { ref: 'main', repo: { full_name: s.target } },
  head: { ref: s.branch, repo: { full_name: s.target }, sha: s.prHead ?? s.head },
});
function lost() {
  console.error('private fixture transport (HTTP 503)');
  process.exitCode = 1;
}
const args = process.argv.slice(2);
assert.equal(process.env.GH_PROMPT_DISABLED, '1');
if (args[0] === 'pr') {
  log('READ required checks');
  assert.deepEqual(args, ['pr', 'checks', '42', '--repo', 'github.com/' + s.target,
    '--required', '--json', 'name,bucket,state']);
  result([{ name: 'independent', bucket: 'pass', state: 'SUCCESS' }]);
} else {
  assert.deepEqual(args.splice(0, 3), ['api', '--hostname', 'github.com']);
  if (args[0] === 'graphql') {
    log('READ graph');
    const request = input();
    assert.match(request.query, /^query/);
    assert.doesNotMatch(request.query, /mutation/);
    const [owner, name] = s.target.split('/');
    assert.deepEqual(request.variables, { owner, name, number: 42 });
    assert.ok(known);
    result({ data: { repository: { nameWithOwner: s.target, pullRequest: {
      number: 42, url: s.prUrl, state: committed ? 'MERGED' : 'OPEN',
      baseRefName: 'main', headRefName: s.branch, headRepository: { nameWithOwner: s.target },
      headRefOid: s.prHead ?? s.head, baseRefOid: s.baseSha,
      headRef: committed ? null : { target: { oid: s.prHead ?? s.head } },
      baseRef: { target: { oid: committed ? s.mergeSha : s.baseSha }, branchProtectionRule: null },
      mergeCommit: committed ? { oid: s.mergeSha } : null,
      mergedAt: committed ? '2026-01-01T00:00:01Z' : null,
      isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null,
      reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [{ isResolved: true }] },
    } } } });
  } else if (args[0] === '--method' && args[1] === 'POST') {
    log('POST ' + pulls);
    assert.deepEqual(args, ['--method', 'POST', pulls, '--input', '-']);
    assert.equal(s.mode, 'missing');
    assert.equal(s.canPush, true);
    assert.equal(fs.statSync(s.publishAttempt).mode & 0o777, 0o600);
    assert.deepEqual(input(), { title: s.title, body: s.body, base: 'main', head: s.branch });
    s.mode = 'open';
    save();
    if (s.lostCreate) lost();
    else result(pull());
  } else if (args[0] === '--method' && args[1] === 'PUT') {
    log('PUT ' + detail + '/merge');
    assert.deepEqual(args, ['--method', 'PUT', detail + '/merge', '--input', '-']);
    assert.equal(s.mode, 'open');
    assert.equal(fs.statSync(s.mergeAttempt).mode & 0o777, 0o600);
    assert.deepEqual(input(), { sha: s.head, merge_method: 'squash' });
    s.mode = 'merged';
    save();
    if (s.lostMerge) lost();
    else result({ merged: true, sha: s.mergeSha });
  } else if (args.includes(pulls)) {
    log('GET ' + pulls);
    assert.deepEqual(args, [
      '--paginate', '--slurp', '--method', 'GET', pulls, '-f', 'state=all',
      '-f', 'head=' + s.target.split('/')[0] + ':' + s.branch, '-f', 'per_page=100',
    ]);
    result([known && !s.hideCreate ? [pull()] : []]);
  } else {
    assert.equal(args.length, 1);
    const [endpoint] = args;
    log('GET ' + endpoint);
    if (endpoint === repo) result({ full_name: s.target, permissions: { push: s.canPush } });
    else if (endpoint === detail) { assert.ok(known); result(pull()); }
    else if (endpoint === repo + '/git/ref/heads/main') result(ref('main', s.baseSha));
    else if (endpoint === repo + '/git/ref/heads/' + s.branch) result(ref(s.branch, s.head));
    else if (endpoint === repo + '/rules/branches/main?per_page=100') {
      result([
        { type: 'pull_request', ruleset_id: 12, parameters: { required_review_thread_resolution: true } },
        { type: 'required_status_checks', ruleset_id: 12, parameters: {
          strict_required_status_checks_policy: true, required_status_checks: [{ context: 'independent' }],
        } },
      ]);
    } else if (endpoint === repo + '/rulesets/12') result({ id: 12, enforcement: 'active', bypass_actors: [] });
    else if (endpoint === repo + '/compare/' + s.baseSha + '...' + s.head + '?per_page=1') {
      result({ status: 'ahead', merge_base_commit: { sha: s.baseSha } });
    } else assert.fail('Unexpected fixture endpoint.');
  }
}
