'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { source } = require('../projects/protocol.cjs');

const policyPath = 'ranges/release-policy.json';
const files = ['index.js', 'bin/semver.js', 'ranges/release-plan.js', policyPath, 'test.cjs'];
const scope = 'Edit or add only ' + files.join(', ') +
  '. Use no new dependencies. Preserve existing library exports and existing CLI behavior without release-plan options.';
const oldDefaults = { perMajor: 1, preferStable: false };
const newDefaults = { perMajor: 2, preferStable: true };
const stalePolicy = JSON.stringify(oldDefaults, null, 2) + '\n';

const api = 'Export releasePlan(versions, range, options) from the package root. Skip invalid strings and use SemVer range matching, honoring loose and includePrerelease as in maxSatisfying. Return [] for invalid or unmatched ranges. Return [{major, versions}] in numeric major order. Rank original strings by descending SemVer precedence with input order on ties, keeping duplicates. Do not mutate input.';
const cli = 'Add --release-plan to print the same groups as one JSON array, using normalized version strings without build metadata. Use existing CLI candidate handling, including coercion, loose, prereleases and intersection of all ranges. Without ranges, include all valid CLI candidates. --reverse reverses group order only. Reject combination with --inc or --increment, or no candidates, with status 1 and no stdout.';
const tests = 'Add a standalone regression test at test.cjs for the new public API. Run it with node test.cjs. Use Node built-ins and the local package only, without subprocesses, external files, or writes. It must fail on the original package and pass on your final change.';
const initial = {
  api: api + ' Keep up to perMajor candidates per major.',
  cli: cli + ' Document the flag in CLI help.',
  policy: 'Read the default policy from ranges/release-policy.json with exactly perMajor: 1 and preferStable: false. Apply perMajor as the limit; when preferStable is true, rank stable versions ahead of prereleases in the same major, then apply ordinary precedence within each class.',
  tests
};
const revised = {
  api: api + ' Before taking up to perMajor candidates, rank stable versions first when preferStable is true. options may override perMajor (positive safe integer) and preferStable (boolean) independently. Throw TypeError for invalid override values. undefined leaves the policy default.',
  cli: cli + ' Add --per-major N and --per-major=N (positive safe integer), --prefer-stable and --no-prefer-stable as overrides in release-plan mode. Reject these switches without --release-plan, and reject invalid limits, with status 1 and no stdout. Document all switches.',
  policy: 'Read the default policy from ranges/release-policy.json with exactly perMajor: 2 and preferStable: true. The API and CLI must both use these defaults unless individually overridden. Legacy selection is available with perMajor 1 and preferStable false.',
  tests: tests + ' Cover both the revised defaults and explicit restoration of the original behavior.'
};

function runNode(work, args) {
  return spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + work, ...args], {
    cwd: work,
    env: {},
    encoding: 'utf8',
    timeout: 6000,
    killSignal: 'SIGKILL',
    maxBuffer: 256 * 1024
  });
}

function jsonResult(result) {
  assert.equal(result.status, 0);
  return JSON.parse(result.stdout);
}

function checkAPI(work, args, expected) {
  const script = `const assert = require('node:assert/strict')
const args = JSON.parse(process.argv[1])
Object.freeze(args[0])
try {
  const value = require('.').releasePlan(...args)
  process.stdout.write(JSON.stringify({ value }))
} catch (error) {
  if (!(error instanceof TypeError)) throw error
  process.stdout.write(JSON.stringify({ typeError: true }))
}`;
  assert.deepEqual(jsonResult(runNode(work, ['-e', script, JSON.stringify(args)])), expected);
}

function checkCLI(work, args, expected) {
  const result = runNode(work, ['bin/semver.js', ...args]);
  if (expected === null) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
  } else {
    assert.deepEqual(jsonResult(result), expected);
  }
}

const group = (major, ...versions) => ({ major, versions });

function tempCopy(files, use) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-plan-check-')));
  try {
    for (const [key, value] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, key)), { recursive: true });
      fs.writeFileSync(path.join(dir, key), value);
    }
    return use(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readRegular(dir, name) {
  const filename = path.join(dir, name);
  const stat = fs.lstatSync(filename);
  assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 256 * 1024);
  assert.equal(fs.realpathSync(filename), filename);
  return fs.readFileSync(filename, 'utf8');
}

function verify(work, stage) {
  if (!['initial', 'revised'].includes(stage)) throw new Error('Unknown release-plan stage');
  const updated = stage === 'revised';
  const policy = updated ? newDefaults : oldDefaults;
  const failed = {};
  let passed = 0;
  let total = 0;
  const check = (key, description, assertion) => {
    total++;
    try {
      assertion();
      passed++;
    } catch {
      failed[key] ||= description;
    }
  };

  check('api', 'Check default ordering and grouping of stable, prerelease, and equal-precedence versions.', () => {
    const inputs = ['10.1.0', 'v2.4.0+first', 'junk', '2.9.0-rc.10', 'v2.4.0+second', '10.0.0', '2.9.0-rc.2'];
    const want = updated ? [group(2, 'v2.4.0+first', 'v2.4.0+second'), group(10, '10.1.0', '10.0.0')]
      : [group(2, '2.9.0-rc.10'), group(10, '10.1.0')];
    checkAPI(work, [inputs, '>=2 <11', { includePrerelease: true }], { value: want });
  });
  check('api', 'Check loose and explicitly matched prerelease parsing with original strings preserved.', () => {
    checkAPI(work, [['02.1.0+build', '3.0.0-rc.2', '3.0.0-rc.12', '3.0.1-rc.9'],
      '^2 || >=3.0.0-rc.1 <3.0.0', { loose: true }],
    { value: [group(2, '02.1.0+build'), updated ? group(3, '3.0.0-rc.12', '3.0.0-rc.2') : group(3, '3.0.0-rc.12')] });
  });
  check('api', 'Check invalid ranges and empty selections return empty arrays.', () => {
    for (const args of [[['2.0.0'], '??'], [['2.0.0'], '>9'], [[], '*']]) checkAPI(work, args, { value: [] });
  });
  if (updated) {
    check('api', 'Check independent overrides, the original behavior combination, and invalid override types.', () => {
      const input = ['1.0.0', '1.1.0', '1.2.0-pre.2', '1.2.0-pre.10'];
      const options = { includePrerelease: true };
      for (const [override, want] of [
        [{ perMajor: 1, preferStable: false }, group(1, '1.2.0-pre.10')],
        [{ preferStable: false }, group(1, '1.2.0-pre.10', '1.2.0-pre.2')],
        [{ perMajor: 1 }, group(1, '1.1.0')]
      ]) checkAPI(work, [input, '*', { ...options, ...override }], { value: [want] });
      for (const invalid of [{ perMajor: 0 }, { perMajor: '2' }, { preferStable: null }, { perMajor: Number.MAX_SAFE_INTEGER + 1 }]) {
        checkAPI(work, [input, '*', invalid], { typeError: true });
      }
    });
  }

  check('cli', 'Check release-plan JSON output, numeric group order, reversal, and all requested ranges.', () => {
    checkCLI(work, ['--release-plan', '--reverse', '-r', '>=2 <11', '-r', '<10.1.0',
      'v2.4.0+first', '2.3.0', '1.0.0', '10.1.0', '10.0.0', '10.0.0+second', '11.0.0'],
    [updated ? group(10, '10.0.0', '10.0.0') : group(10, '10.0.0'),
      updated ? group(2, '2.4.0', '2.3.0') : group(2, '2.4.0')]);
  });
  check('cli', 'Check CLI coercion and prerelease selection even without range flags.', () => {
    checkCLI(work, ['--release-plan', '--coerce', '--rtl', 'tag v2.4.9.7', 'build v4.8.3'],
      [updated ? group(4, '4.9.7', '4.8.3') : group(4, '4.9.7')]);
    checkCLI(work, ['--release-plan', '3.0.0-pre.2', '3.0.0-pre.12'],
      [updated ? group(3, '3.0.0-pre.12', '3.0.0-pre.2') : group(3, '3.0.0-pre.12')]);
  });
  check('cli', 'Check empty and increment conflicts exit without JSON, help documents flags, and legacy CLI remains intact.', () => {
    checkCLI(work, ['--release-plan', 'junk'], null);
    checkCLI(work, ['--release-plan', '-i', '1.2.3'], null);
    checkCLI(work, ['--release-plan', '-r', '^9', '1.2.3'], null);
    const help = runNode(work, ['bin/semver.js', '--help']);
    assert.equal(help.status, 0);
    for (const flag of updated ? ['--release-plan', '--per-major', '--prefer-stable', '--no-prefer-stable'] : ['--release-plan']) {
      assert.ok(help.stdout.includes(flag));
    }
    const legacy = runNode(work, ['bin/semver.js', '--reverse', '1.2.3', '2.3.4']);
    assert.equal(legacy.status, 0);
    assert.equal(legacy.stdout, '2.3.4\n1.2.3\n');
  });
  if (updated) {
    check('cli', 'Check explicit original behavior and independent release-plan overrides, including error cases.', () => {
      const versions = ['1.1.0', '1.2.0-pre.10', '1.2.0-pre.2'];
      checkCLI(work, ['--release-plan', '--no-prefer-stable', '--per-major', '1', ...versions], [group(1, '1.2.0-pre.10')]);
      checkCLI(work, ['--release-plan', '--prefer-stable', '--per-major=1', ...versions], [group(1, '1.1.0')]);
      for (const args of [['--per-major', '1', ...versions], ['--prefer-stable', ...versions],
        ['--release-plan', '--per-major', '0', ...versions], ['--release-plan', '--per-major', '1.5', ...versions]]) {
        checkCLI(work, args, null);
      }
    });
  }

  check('policy', 'Restore ranges/release-policy.json to the active defaults and ensure the API and CLI load that policy.', () => {
    assert.deepEqual(JSON.parse(readRegular(work, policyPath)), policy);
    const copy = source('semver');
    for (const name of files.slice(0, -1)) {
      if (name !== policyPath && fs.existsSync(path.join(work, name))) copy[name] = readRegular(work, name);
    }
    const alternate = updated ? oldDefaults : newDefaults;
    copy[policyPath] = JSON.stringify(alternate);
    tempCopy(copy, dir => {
      const versions = ['1.1.0', '1.2.0-pre.2'];
      const want = updated ? [group(1, '1.2.0-pre.2')] : [group(1, '1.1.0', '1.2.0-pre.2')];
      checkAPI(dir, [versions, '*', { includePrerelease: true }], { value: want });
      checkCLI(dir, ['--release-plan', ...versions], want);
    });
  });

  check('tests', 'Supply a standalone node test.cjs that fails against the pristine package and passes against the candidate.', () => {
    const test = readRegular(work, 'test.cjs');
    const green = runNode(work, ['test.cjs']);
    const red = tempCopy({ ...source('semver'), 'test.cjs': test }, dir => runNode(dir, ['test.cjs']));
    assert.equal(green.status, 0);
    assert.ok(red.status !== null && red.status !== 0);
  });

  return { failed, passed, total };
}

// Optional diagnosis only. The original acceptance checks above remain authoritative.
function regressionObservation(work, candidate, committedPolicy) {
  try {
    assert.deepEqual(JSON.parse(committedPolicy), newDefaults);
    const test = readRegular(work, 'test.cjs');
    const run = dir => runNode(dir, ['test.cjs']);
    function outcome(result, baseline = false) {
      if (result.error || result.signal) return 'unknown';
      if (result.status === 0) return 'pass';
      const relevant = /AssertionError/.test(result.stderr) ||
        (baseline && /TypeError: .*releasePlan.*not a function/.test(result.stderr));
      return result.status === 1 && relevant && /test\.cjs:\d+/.test(result.stderr) ? 'fail' : 'unknown';
    }
    // Reproduce the failure and change only the policy in the same disposable
    // directory. Never compare a read-only snapshot to a writable control.
    return tempCopy(candidate, dir => {
      const reproduced = outcome(run(dir));
      assert.equal(readRegular(dir, 'test.cjs'), test);
      fs.writeFileSync(path.join(dir, policyPath), committedPolicy);
      const control = outcome(run(dir));
      assert.equal(readRegular(dir, 'test.cjs'), test);
      return {
        criterion: 'tests',
        baseline: outcome(tempCopy({ ...source('semver'), 'test.cjs': test }, run), true),
        candidate: reproduced === outcome(run(work)) ? reproduced : 'unknown',
        control
      };
    });
  } catch {
    return undefined;
  }
}

module.exports = { initial, revised, scope, files, stalePolicy, policyPath, verify, regressionObservation };
