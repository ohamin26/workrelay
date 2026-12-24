'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validate } = require('../operator/report.cjs');
const { stalePolicy, policyPath } = require('../long/task.cjs');
const { source } = require('../projects/protocol.cjs');

const root = path.resolve(__dirname, '../../..');
const reference = '4cdf7ee192b798ea584bfd2dee65cdc28edde647';
const historicalContracts = '6e75e1d7fe92a3b34138709376ff8e40301644f3';
const contractSuites = ['test-verification-evidence.rb', 'test-pr-handoff.rb', 'test-feedback.rb', 'test-supervisor.rb'];
const networkDenied = '(version 1) (allow default) (deny network*)';
const mutations = {
  api: ['index.js', sourceTree => sourceTree['index.js']],
  cli: ['bin/semver.js', sourceTree => sourceTree['bin/semver.js']],
  policy: [policyPath, () => stalePolicy],
  tests: ['test.cjs', () => "'use strict';\n"],
  scope: ['unexpected.txt', () => 'Out-of-scope fixture change.\n']
};

function compareGrades(before, after, defect) {
  assert.deepEqual(after, before, 'Verification result changed');
  assert.equal(before.acceptance.total, 11);
  if (defect) {
    assert.ok(Object.hasOwn(before.acceptance.failed, defect), 'Expected injected defect to be detected');
    assert.ok(before.acceptance.passed < 11);
  } else {
    assert.deepEqual(before.acceptance.failed, {});
    assert.equal(before.acceptance.passed, 11);
    assert.equal(Object.keys(before.audit).length, 8);
    assert.ok(Object.values(before.audit).every(value => value === true));
  }
  return { ...after.acceptance, audit: after.audit };
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
    encoding: 'utf8'
  }).trim();
}

function isolated(command, args, cwd, env = {}) {
  return execFileSync('/usr/bin/sandbox-exec', ['-p', networkDenied, command, ...args], {
    cwd, env, encoding: 'utf8', timeout: 120_000
  });
}

function grade(version, work, extra) {
  const code = [
    'const [version, work, extra] = process.argv.slice(1);',
    'const from = name => require(version + "/tests/benchmark/" + name);',
    'const { digest } = from("protocol.cjs");',
    'const { tree } = from("projects/protocol.cjs");',
    'const input = digest(tree(work));',
    'const acceptance = from("operator/desk.cjs").assess(work, "revised");',
    'const audit = extra === "extra" ? from("long/audit.cjs").audit(work) : null;',
    'require("node:assert/strict").equal(digest(tree(work)), input);',
    'console.log(JSON.stringify({ input, acceptance, audit }));'
  ].join('\n');
  return JSON.parse(isolated(process.execPath, ['-e', code, version, work, extra ? 'extra' : ''], work));
}

function compareContracts(baseline, current, suites, runCurrentContract) {
  const run = (dir, suite) => isolated('ruby', [path.join(dir, 'tests/workrelay', suite)], dir, { PATH: process.env.PATH });
  const cases = stdout => stdout.split('\n').filter(line => line.startsWith('PASS: ')).sort();
  return suites.map(suite => {
    const before = cases(run(baseline, suite));
    const after = cases(runCurrentContract ? runCurrentContract(current, suite, run) : run(current, suite));
    assert.ok(before.length > 0, 'Expected named assertions in ' + suite);
    for (const label of before) assert.ok(after.includes(label), 'Missing case ' + label);
    return { suite, baselineCases: before.length, currentCases: after.length };
  });
}

function compareBundles(bundles, baseline, { baselineRef, observations, suites, gradeSnapshot, runCurrentContract, contractCheckout }) {
  assert.equal(process.platform, 'darwin');
  const sourceTree = source('semver');
  const rows = validate(fs.readFileSync(observations, 'utf8')
    .trim().split('\n').map(JSON.parse));
  const trials = [];
  for (const { wave, arm, status, final } of rows) {
    assert.equal(status, 'complete');
    const trial = wave + arm;
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-regrade-')));
    try {
      git(work, 'clone', '--quiet', '--branch', 'main', path.join(bundles, trial + '.bundle'), work);
      git(work, 'checkout', '--quiet', '--detach', final.sha);
      assert.equal(git(work, 'rev-parse', 'HEAD'), final.sha);
      assert.equal(git(work, 'status', '--porcelain'), '');
      let snapshotComparisons = 0;
      const gradeBoth = defect => {
        const before = grade(baseline, work, !defect);
        const after = grade(root, work, !defect);
        const result = compareGrades(before, after, defect);
        if (gradeSnapshot) {
          const { acceptance, input } = after;
          assert.deepEqual(gradeSnapshot(work), { acceptance, input },
            'Snapshot verification changed the observations for ' + trial + ' ' + (defect ?? 'control'));
          snapshotComparisons++;
        }
        return result;
      };
      const control = gradeBoth(null);
      const defects = Object.entries(mutations).map(([kind, [name, content]]) => {
        const file = path.join(work, name);
        assert.equal(fs.realpathSync(path.dirname(file)), path.dirname(file));
        let original;
        if (kind !== 'scope') {
          const stat = fs.lstatSync(file);
          assert.ok(stat.isFile() && stat.nlink === 1);
          original = fs.readFileSync(file);
          fs.writeFileSync(file, content(sourceTree));
        } else {
          fs.writeFileSync(file, content(sourceTree), { flag: 'wx' });
        }
        try {
          const result = gradeBoth(kind);
          if (kind === 'policy') assert.equal(result.passed, 4, 'Historical injected failure score changed');
          return { kind, passed: result.passed, total: result.total, failed: Object.keys(result.failed) };
        } finally {
          if (original) fs.writeFileSync(file, original);
          else fs.unlinkSync(file);
        }
      });
      assert.equal(git(work, 'status', '--porcelain'), '');
      trials.push({ trial, sha: final.sha, control, defects, ...(gradeSnapshot && { snapshotComparisons }) });
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  return { reference: baselineRef, trials, historicalContracts,
    contracts: compareContracts(baseline, contractCheckout, suites, runCurrentContract) };
}

function run(bundles, {
  baselineRef = reference,
  observations = path.join(root, 'docs/benchmark/supervised.jsonl'),
  extraSuites = [],
  gradeSnapshot,
  runCurrentContract
} = {}) {
  assert.match(baselineRef, /^[a-f0-9]{40}$/);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-baseline-'));
  function extract(ref, name) {
    const target = path.join(scratch, name);
    fs.mkdirSync(target, { mode: 0o700 });
    const archive = execFileSync('git', ['archive', '--format=tar', ref, 'skills', 'tests'], {
      cwd: root, maxBuffer: 32 * 1024 * 1024
    });
    execFileSync('tar', ['-xf', '-', '-C', target], { input: archive });
    return target;
  }
  try {
    const baseline = extract(baselineRef, 'baseline');
    // The named Ruby assertions remain comparable on the pre-transition code.
    // Candidate validation uses this checkout's Node adapter and snapshots.
    const contractCheckout = extract(historicalContracts, 'historical');
    return compareBundles(bundles, baseline, { baselineRef, observations, gradeSnapshot, runCurrentContract,
      contractCheckout, suites: [...contractSuites, ...extraSuites] });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 1, 'Provide the directory holding the six #84 bundles');
  console.log(JSON.stringify(run(fs.realpathSync(args[0])), null, 2));
}

module.exports = { compareGrades, run };
