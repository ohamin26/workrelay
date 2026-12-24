'use strict';

// Local fixture shared by the PR replays. State lives in the caller's scratch
// directory and its executable receives no credentials or network transport.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function mockGitHub(directory) {
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
  const config = read('remote.json');
  const pulls = read('pulls.json');
  const args = process.argv.slice(3);
  assert.deepEqual(args.splice(0, 3), ['api', '--hostname', 'github.com']);
  const repo = 'repos/' + config.target;
  const endpoint = args.find(arg => arg.startsWith('repos/'));
  const methodIndex = args.indexOf('--method');
  const method = methodIndex < 0 ? 'GET' : args[methodIndex + 1];
  fs.appendFileSync(path.join(directory, 'requests.log'), method + ' ' + endpoint + '\n');
  const respond = value => console.log(JSON.stringify(value));

  if (method === 'POST' && endpoint === repo + '/pulls') {
    assert.deepEqual(args, ['--method', 'POST', endpoint, '--input', '-']);
    const { prTemplate: pull, title, body } = config;
    assert.deepEqual(JSON.parse(fs.readFileSync(0, 'utf8')),
      { title, body, base: pull.base.ref, head: pull.head.ref });
    assert.equal(pulls.length, 0, 'Duplicate creation request');
    fs.writeFileSync(path.join(directory, 'pulls.json'), JSON.stringify([pull]));
    return respond(pull);
  }

  assert.equal(method, 'GET');
  if (endpoint === repo) return respond(config.repository);
  if (endpoint === repo + '/pulls') {
    assert.ok(args.includes('--paginate') && args.includes('--slurp') && args.includes('state=all'));
    const head = config.target.split('/')[0] + ':' + config.prTemplate.head.ref;
    assert.ok(args.includes('head=' + head));
    const base = args.find(arg => arg.startsWith('base='));
    return respond([[], pulls.filter(pull => !base || base === 'base=' + pull.base.ref)]);
  }
  if (endpoint === repo + '/pulls/42') {
    assert.equal(pulls.length, 1);
    return respond(pulls[0]);
  }
  const prefix = repo + '/git/ref/heads/';
  assert.ok(endpoint?.startsWith(prefix), 'Unexpected fixture endpoint');
  const branch = endpoint.slice(prefix.length);
  assert.ok(Object.hasOwn(config.refs, branch));
  return respond({ ref: 'refs/heads/' + branch, object: { type: 'commit', sha: config.refs[branch] } });
}

function configureMock(directory, target, base, branch, baseSha, branchSha, title, body) {
  const repo = { full_name: target };
  const prTemplate = {
    number: 42, html_url: 'https://github.com/' + target + '/pull/42', state: 'open', draft: false,
    base: { ref: base, repo }, head: { ref: branch, repo, sha: branchSha },
  };
  const settings = {
    target, repository: { ...repo, permissions: { push: true } }, title, body, prTemplate,
    refs: { [base]: baseSha, [branch]: branchSha },
  };
  for (const [name, value] of Object.entries({ 'remote.json': JSON.stringify(settings), 'pulls.json': '[]',
    'requests.log': '', 'body.md': body })) {
    fs.writeFileSync(path.join(directory, name), value, { mode: 0o600 });
  }
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const command = [process.execPath, __filename, directory].map(quote).join(' ');
  const executable = path.join(directory, 'gh');
  if (!fs.existsSync(executable)) {
    fs.writeFileSync(executable, '#!/bin/sh\nexec ' + command + ' "$@"\n', { flag: 'wx', mode: 0o700 });
  }
  return { executable, prTemplate };
}

if (require.main === module) mockGitHub(process.argv[2]);
module.exports = { configureMock };
