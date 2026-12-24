'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const file = process.env.WORKRELAY_HANDOFF_REMOTE;
const remote = JSON.parse(fs.readFileSync(file, 'utf8'));
const { target, branch, base, head, baseSha, prUrl } = remote;
const repo = 'repos/' + target;
const pulls = repo + '/pulls';
const detail = pulls + '/42';
const args = process.argv.slice(2);
assert.deepEqual(args.splice(0, 3), ['api', '--hostname', 'github.com']);
assert.equal(process.env.GH_PROMPT_DISABLED, '1');
assert.equal(process.env.GH_NO_UPDATE_NOTIFIER, '1');

const result = value => console.log(JSON.stringify(value));
const log = value => fs.appendFileSync(process.env.WORKRELAY_HANDOFF_CALLS, value + '\n');
const ref = (name, sha) => ({ ref: 'refs/heads/' + name, object: { type: 'commit', sha } });
const pull = () => ({
  number: 42, html_url: prUrl, state: 'open', draft: false,
  base: { ref: base, repo: { full_name: target } },
  head: { ref: branch, repo: { full_name: target }, sha: head },
});

if (args[0] === '--method' && args[1] === 'POST') {
  log('POST ' + pulls);
  assert.deepEqual(args, ['--method', 'POST', pulls, '--input', '-']);
  assert.equal(remote.canPush, true);
  assert.equal(remote.exists, false, 'The remote received a duplicate POST.');
  assert.deepEqual(JSON.parse(fs.readFileSync(0, 'utf8')), {
    base, head: branch, title: remote.title, body: remote.body,
  });
  const attempt = fs.readFileSync(remote.attempt);
  const pin = JSON.parse(fs.readFileSync(remote.pin, 'utf8'));
  for (const file of [remote.attempt, remote.pin]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(pin.schemaVersion, 2);
  assert.equal(pin.attemptSha256, createHash('sha256').update(attempt).digest('hex'));
  remote.exists = true;
  fs.writeFileSync(file, JSON.stringify(remote));
  if (remote.lostResponse) {
    console.error('Private mock failure (HTTP 503)');
    process.exitCode = 1;
  } else result(pull());
} else if (args.includes(pulls)) {
  log('GET ' + pulls);
  assert.deepEqual(args, [
    '--paginate', '--slurp', '--method', 'GET', pulls, '-f', 'state=all',
    '-f', 'head=' + target.split('/')[0] + ':' + branch, '-f', 'per_page=100',
  ]);
  result([remote.exists && !remote.hidden ? [pull()] : []]);
} else {
  assert.equal(args.length, 1);
  const [endpoint] = args;
  log('GET ' + endpoint);
  if (endpoint === repo) result({ full_name: target, permissions: { push: remote.canPush } });
  else if (endpoint === detail) { assert.ok(remote.exists); result(pull()); }
  else if (endpoint === repo + '/git/ref/heads/' + base) result(ref(base, baseSha));
  else if (endpoint === repo + '/git/ref/heads/' + branch) result(ref(branch, head));
  else assert.fail('Unexpected handoff fixture endpoint.');
}
