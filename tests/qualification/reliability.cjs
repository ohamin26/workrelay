'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compareGrades } = require('../benchmark/efficient/reliability.cjs');
const { defects, reference } = require('../benchmark/balanced/reliability.cjs');
const { git, offlineGrade } = require('../benchmark/balanced/regrade.cjs');
const { validate } = require('../benchmark/operator/report.cjs');
const { source } = require('../benchmark/projects/protocol.cjs');
const { execute, inputs, withRuntime } = require('./snapshot.cjs');

const root = path.resolve(__dirname, '../..');
const observations = path.join(root, 'docs/benchmark/segments.jsonl');
const historical = path.join(root, 'docs/benchmark/balanced-reliability.json');

async function compareInput(work, baseline, defect, isolated, direct = offlineGrade) {
  const includeAudit = !defect;
  const before = direct(work, { version: baseline, includeAudit });
  const after = direct(work, { includeAudit });
  const result = compareGrades(before, after, defect);
  const observed = await isolated(work);
  assert.equal(observed.isolated, true, 'Expected OS-isolated verification');
  assert.deepEqual({ input: observed.input, acceptance: observed.result },
    { input: after.input, acceptance: after.acceptance }, 'OS isolation changed the input fingerprint or verdict');
  return { input: after.input, ...result };
}

function archivedBaseline(directory) {
  const target = path.join(directory, 'baseline');
  fs.mkdirSync(target, { mode: 0o700 });
  const archive = execFileSync('git', ['archive', '--format=tar', reference, 'tests'], {
    cwd: root, maxBuffer: 32 * 1024 * 1024, timeout: 60_000,
  });
  execFileSync('tar', ['-xf', '-', '-C', target], { input: archive, timeout: 60_000 });
  return target;
}

async function compareBundles(bundles, isolated) {
  const rows = validate(fs.readFileSync(observations, 'utf8').trim().split('\n').map(JSON.parse));
  const injections = Object.entries(defects(source('semver')));
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-ts-reliability-')));
  try {
    const baseline = archivedBaseline(temporary);
    const trials = [];
    for (const row of rows) {
      const trial = row.wave + row.arm;
      const work = path.join(temporary, trial);
      assert.equal(row.status, 'complete');
      git(temporary, 'clone', '--quiet', '--branch', 'main', path.join(bundles, trial + '.bundle'), work);
      git(work, 'checkout', '--quiet', '--detach', row.final.sha);
      assert.equal(git(work, 'rev-parse', 'HEAD'), row.final.sha);
      const clean = () => assert.equal(git(work, 'status', '--porcelain', '--untracked-files=all'), '');
      clean();
      const control = await compareInput(work, baseline, null, isolated);
      const defects = [];
      for (const [kind, [name, content]] of injections) {
        // The original rollback helper is synchronous. Hold the temporary
        // fixture modification until the asynchronous snapshot finishes.
        const result = await restoreAfterAsync(work, name, content, () =>
          compareInput(work, baseline, kind, isolated));
        if (kind === 'policy') assert.equal(result.passed, 4, 'The recorded stale policy score changed');
        defects.push({ kind, ...result });
      }
      clean();
      trials.push({ trial, sha: row.final.sha, control, defects, snapshotComparisons: defects.length + 1 });
    }
    const prior = JSON.parse(fs.readFileSync(historical, 'utf8'));
    assert.equal(prior.reference, reference);
    assert.deepEqual(trials, prior.trials, 'The snapshot replay changed the published reliability observations');
    return { reference, comparison: 'baseline direct, current direct, current isolated',
      snapshotIsolation: 'macOS Seatbelt', trials };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

// Async counterpart of the historical restoreAfter helper.
async function restoreAfterAsync(work, name, content, check) {
  const file = path.join(work, name);
  assert.equal(fs.realpathSync(path.dirname(file)), path.dirname(file));
  const temporary = name === 'unexpected.txt';
  let original;
  if (temporary) fs.writeFileSync(file, content, { flag: 'wx' });
  else {
    assert.equal(fs.realpathSync(file), file);
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile() && stat.nlink === 1);
    original = fs.readFileSync(file);
    fs.writeFileSync(file, content);
  }
  try {
    return await check();
  } finally {
    if (temporary) fs.unlinkSync(file);
    else fs.writeFileSync(file, original);
  }
}

async function run(bundles) {
  assert.equal(process.platform, 'darwin', 'The isolated verification replay requires macOS Seatbelt');
  return withRuntime(runtime => compareBundles(fs.realpathSync(bundles),
    work => execute(inputs(work, process.execPath), false, runtime)));
}

if (require.main === module) {
  const [bundles, ...extra] = process.argv.slice(2);
  if (!bundles || extra.length) {
    process.stderr.write('Usage: node tests/qualification/reliability.cjs DIRECTORY_WITH_SIX_112_BUNDLES\n');
    process.exitCode = 1;
  } else {
    run(bundles).then(result => process.stdout.write(JSON.stringify(result, null, 2) + '\n'), error => {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    });
  }
}

module.exports = { compareInput, restoreAfterAsync, run };
