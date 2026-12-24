'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validate } = require('../operator/report.cjs');
const { compareGrades } = require('../efficient/reliability.cjs');
const { policyPath, stalePolicy } = require('../long/task.cjs');
const { source } = require('../projects/protocol.cjs');
const { git, offlineGrade } = require('./regrade.cjs');

const root = path.resolve(__dirname, '../../..');
const reference = '7b412e11dbd404110c539a5c5622577f36cc3803';
const observations = path.join(root, 'docs/benchmark/segments.jsonl');

function defects(sourceTree) {
  return {
    api: ['index.js', sourceTree['index.js']],
    cli: ['bin/semver.js', sourceTree['bin/semver.js']],
    policy: [policyPath, stalePolicy],
    tests: ['test.cjs', "'use strict';\n"],
    scope: ['unexpected.txt', 'Out-of-scope fixture change.\n']
  };
}

function snapshotGrade(work) {
  const output = execFileSync('ruby', [path.resolve(__dirname, '../recovery/snapshot.rb'), work, process.execPath],
    { cwd: work, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 120_000 });
  const { result, input, isolated } = JSON.parse(output);
  assert.equal(isolated, true, 'Expected OS-isolated verification');
  return { acceptance: result, input };
}

function compareInput(work, baseline, defect, { direct = offlineGrade, isolated = snapshotGrade } = {}) {
  const includeAudit = !defect;
  const before = direct(work, { version: baseline, includeAudit });
  const after = direct(work, { includeAudit });
  const result = compareGrades(before, after, defect);
  assert.deepEqual(isolated(work), { acceptance: after.acceptance, input: after.input },
    'OS isolation changed the input fingerprint or verdict');
  return { input: after.input, ...result };
}

function restoreAfter(work, name, content, check) {
  const file = path.join(work, name);
  assert.equal(fs.realpathSync(path.dirname(file)), path.dirname(file));
  if (name === 'unexpected.txt') {
    fs.writeFileSync(file, content, { flag: 'wx' });
    try {
      return check();
    } finally {
      fs.unlinkSync(file);
    }
  }
  assert.equal(fs.realpathSync(file), file);
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && stat.nlink === 1);
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, content);
  try {
    return check();
  } finally {
    fs.writeFileSync(file, original);
  }
}

function run(bundles) {
  assert.equal(process.platform, 'darwin', 'The isolated verification replay requires macOS Seatbelt');
  const rows = validate(fs.readFileSync(observations, 'utf8').trim().split('\n').map(JSON.parse));
  const injections = Object.entries(defects(source('semver')));
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-reliability-')));
  try {
    const baseline = path.join(temporary, 'baseline');
    fs.mkdirSync(baseline, { mode: 0o700 });
    const archive = execFileSync('git', ['archive', '--format=tar', reference, 'tests'], {
      cwd: root, maxBuffer: 32 * 1024 * 1024
    });
    execFileSync('tar', ['-xf', '-', '-C', baseline], { input: archive });
    const trials = rows.map(row => {
      const trial = row.wave + row.arm;
      const work = path.join(temporary, trial);
      assert.equal(row.status, 'complete');
      git(temporary, 'clone', '--quiet', '--branch', 'main', path.join(bundles, trial + '.bundle'), work);
      git(work, 'checkout', '--quiet', '--detach', row.final.sha);
      assert.equal(git(work, 'rev-parse', 'HEAD'), row.final.sha);
      assert.equal(git(work, 'status', '--porcelain', '--untracked-files=all'), '');

      const control = compareInput(work, baseline, null);
      const defects = injections.map(([kind, [name, content]]) => restoreAfter(work, name, content, () => {
        const result = compareInput(work, baseline, kind);
        if (kind === 'policy') assert.equal(result.passed, 4, 'The recorded stale policy score changed');
        return { kind, ...result };
      }));
      assert.equal(git(work, 'status', '--porcelain', '--untracked-files=all'), '');
      return { trial, sha: row.final.sha, control, defects, snapshotComparisons: defects.length + 1 };
    });
    return { reference, comparison: 'baseline direct, current direct, current isolated',
      snapshotIsolation: 'macOS Seatbelt', trials };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Usage: node reliability.cjs DIRECTORY_WITH_SIX_112_BUNDLES');
  console.log(JSON.stringify(run(fs.realpathSync(args[0])), null, 2));
}

module.exports = { compareInput, defects, reference, restoreAfter };
