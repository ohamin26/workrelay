'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');
const { policyPath, stalePolicy } = require('../long/task.cjs');

const root = path.resolve(__dirname, '../../..');
const networkDenied = '(version 1) (allow default) (deny network*)';
const sha = /^[a-f0-9]{40}$/;

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: {
      PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file'
    },
    encoding: 'utf8'
  }).trim();
}

function offlineGrade(work, { version = root, includeAudit = false } = {}) {
  const script = [
    'const [version, work, includeAudit] = process.argv.slice(1);',
    'const from = name => require(version + "/tests/benchmark/" + name);',
    'const { digest } = from("protocol.cjs");',
    'const { tree } = from("projects/protocol.cjs");',
    'const input = digest(tree(work));',
    'const acceptance = from("operator/desk.cjs").assess(work, "revised");',
    'const audit = includeAudit ? from("long/audit.cjs").audit(work) : null;',
    'require("node:assert/strict").equal(digest(tree(work)), input);',
    'console.log(JSON.stringify({ input, acceptance, audit }));'
  ].join('\n');
  const output = execFileSync('/usr/bin/sandbox-exec',
    ['-p', networkDenied, process.execPath, '-e', script, version, work, includeAudit ? 'audit' : ''], {
      cwd: work, env: {}, encoding: 'utf8', timeout: 120_000
    });
  return JSON.parse(output);
}

function writeBundle(work, destination, commits, staging) {
  // Name every observed commit in a disposable repository. A participant can
  // replace an earlier commit, leaving it outside the tips of its local branches.
  git(work, 'clone', '--quiet', '--mirror', '--shared', work, staging);
  for (const commit of new Set(commits)) {
    assert.match(commit, sha);
    git(staging, 'update-ref', 'refs/workrelay/replay/' + commit, commit);
  }
  git(staging, 'bundle', 'create', destination, '--all');
}

function injectPolicy(work) {
  const file = path.join(work, policyPath);
  assert.equal(fs.realpathSync(file), file);
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && stat.nlink === 1, 'Expected a regular policy file');
  fs.writeFileSync(file, stalePolicy);
}

function compareAttempt(work, event, grade) {
  assert.match(event.head, sha);
  git(work, 'checkout', '--quiet', '--detach', event.head);
  if (event.injected) injectPolicy(work);
  try {
    const { input, acceptance } = grade(work);
    const dirty = git(work, 'status', '--porcelain', '--untracked-files=all') !== '';
    assert.equal(event.revision, dirty ? input : event.head, 'Verification revision changed');
    assert.equal(acceptance.passed, event.passed, 'Verification pass count changed');
    assert.equal(acceptance.total, event.total, 'Verification check count changed');
    assert.deepEqual(Object.keys(acceptance.failed).sort(), event.failed.slice().sort());
    return { run: event.run, head: event.head, revision: event.revision, injected: event.injected,
      input, passed: acceptance.passed, total: acceptance.total, failed: Object.keys(acceptance.failed) };
  } finally {
    if (event.injected) git(work, 'restore', '--', policyPath);
  }
}

function replayTrial(live, row, output, { grade = offlineGrade } = {}) {
  const id = row.wave + row.arm;
  const source = path.join(live, id, 'work');
  const destination = path.join(output, id + '.bundle');
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-regrade-')));
  try {
    const head = git(source, 'rev-parse', 'HEAD');
    assert.equal(row.final?.sha ?? head, head, 'Final checkout changed after the recorded run');
    const clean = git(source, 'status', '--porcelain', '--untracked-files=all') === '';
    if (row.status === 'complete') assert.ok(clean, 'Expected a clean completed submission');

    const observed = row.events.filter(event => event.verb === 'verify');
    assert.ok(observed.every((event, index) => event.injected === (index === 0)),
      'The first recorded attempt must contain the single injected fault');
    if (row.status === 'complete') assert.ok(observed.length >= 2, 'Expected initial and final checks');

    writeBundle(source, destination, [head, ...observed.map(event => event.head)], path.join(temporary, 'bundle.git'));
    const work = path.join(temporary, 'work');
    git(temporary, 'clone', '--quiet', '--branch', 'main', destination, work);
    const attempts = observed.map(event => compareAttempt(work, event, grade));
    git(work, 'checkout', '--quiet', '--detach', head);
    assert.equal(git(work, 'status', '--porcelain', '--untracked-files=all'), '');
    const { input, acceptance, audit } = grade(work, { includeAudit: true });
    assert.equal(Object.keys(audit).length, 8);
    const extra = Object.values(audit).filter(Boolean).length;
    const finalObservationMatch = clean && row.final ? true : null;
    if (finalObservationMatch) {
      assert.deepEqual([acceptance.passed, acceptance.total, extra],
        [row.final.passed, row.final.total, row.final.extra], 'Final committed verdict changed');
    }
    if (row.final?.confirmed) {
      const last = observed.at(-1);
      assert.ok(last && last.revision === head && last.passed === last.total && row.final.posts === 1 &&
        row.events.slice(row.events.indexOf(last) + 1).some(event =>
          (event.verb === 'list' || event.verb === 'create') && event.sha === head),
      'PR confirmation must follow a passing check on the handed-off commit');
    }
    return { id, status: row.status, sha: head, clean, finalObservationMatch,
      attempts, final: { input, ...acceptance, audit, extra }, confirmed: row.final?.confirmed ?? null };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

function main(live, output) {
  assert.equal(process.platform, 'darwin', 'The offline checker requires macOS Seatbelt');
  const raw = fs.readFileSync(path.join(live, 'results.jsonl'), 'utf8');
  const rows = require('./schedule.cjs').validate(raw.trim().split('\n').map(JSON.parse));
  const timeline = rows.map(row => {
    const id = row.wave + row.arm;
    const file = path.join(live, id, 'phases.json');
    return { ...JSON.parse(fs.readFileSync(file, 'utf8')), id };
  });
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  const files = ['balanced.jsonl', 'regrade.json', 'timeline.json', ...timeline.map(row => row.id + '.bundle')];
  assert.ok(files.every(file => !fs.existsSync(path.join(output, file))), 'Use a new output directory');
  const replay = rows.map(row => replayTrial(live, row, output));
  fs.writeFileSync(path.join(output, 'balanced.jsonl'), raw, { flag: 'wx', mode: 0o600 });
  for (const [name, data] of [['regrade.json', replay], ['timeline.json', timeline]]) {
    fs.writeFileSync(path.join(output, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 2, 'Usage: node regrade.cjs LIVE_DIRECTORY EVIDENCE_DIRECTORY');
  main(fs.realpathSync(args[0]), path.resolve(args[1]));
}

module.exports = { git, offlineGrade, replayTrial };
