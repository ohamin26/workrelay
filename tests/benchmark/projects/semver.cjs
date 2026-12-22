'use strict';

const assert = require('node:assert/strict');

const requirements = [
  'Export maxSatisfyingPerMajor(versions, range, options) from the package root. For an array of version strings, skip invalid strings and versions outside the range, and return the highest satisfying version for each major number in ascending numeric major order. Use SemVer precedence. Return an empty array for an invalid range or when nothing qualifies.',
  'Return the original strings, including any accepted prefixes and build metadata. When versions in a major have equal SemVer precedence, keep the first matching input. Honor loose and includePrerelease in parsing and range matching, using the same defaults and options as maxSatisfying. Preserve the input array.',
  'Add and document --max-per-major in CLI help. Apply it to the versions accepted by the existing CLI pipeline, including coercion, loose parsing, prerelease matching and intersection of all supplied ranges. Print one normalized version per major without build metadata. Print them in ascending numeric major order by default and descending with --reverse.',
  'Reject --max-per-major combined with --inc or --increment with exit status 1 and empty stdout, even for a single version. With no matching versions, keep the usual CLI failure status 1 and empty stdout. Preserve CLI behavior for invocations without --max-per-major.'
];

const files = ['index.js', 'ranges/max-satisfying-per-major.js', 'bin/semver.js'];

async function checks({ pkg, cli }) {
  const semver = require(pkg);
  const select = (...args) => semver.maxSatisfyingPerMajor(...args);
  function expectCli(args, status, stdout) {
    const actual = cli(...args);
    assert.equal(actual.status, status);
    assert.equal(actual.stdout.replace(/\r\n/g, '\n'), stdout);
  }

  return {
    'api-order-and-range': () => {
      const versions = Object.freeze([
        '10.3.4', 'v2.7.0', 'junk', '2.9.0', '10.1.0', '1.2.3', '10.12.2', '2.11.0'
      ]);
      assert.deepEqual(select(versions, '>=2.0.0 <10.10.0'), ['2.11.0', '10.3.4']);
      assert.deepEqual(select(versions, '^2.0.0 <2.8.0'), ['v2.7.0']);
    },
    'api-original-and-tie': () => {
      const versions = ['3.9.0+007', 'v3.9.0+999', '3.9.0-rc.1', '8.2.0+nightly'];
      assert.deepEqual(select(versions, '*', { includePrerelease: true }), ['3.9.0+007', '8.2.0+nightly']);
      assert.deepEqual(select(versions.toReversed(), '*'), ['v3.9.0+999', '8.2.0+nightly']);
    },
    'api-filter-options': () => {
      const versions = ['=v02.4.0', '3.0.0-alpha.11', '3.0.0-alpha.2', '4.0.0'];
      assert.deepEqual(select(versions, '*'), ['4.0.0']);
      assert.deepEqual(select(versions, '*', { loose: true }), ['=v02.4.0', '4.0.0']);
      assert.deepEqual(select(versions, '*', { loose: true, includePrerelease: true }),
        ['=v02.4.0', '3.0.0-alpha.11', '4.0.0']);
      assert.deepEqual(select(versions, '>=3.0.0-alpha.2 <3.0.0'), ['3.0.0-alpha.11']);
    },
    'api-empty-and-invalid': () => {
      assert.deepEqual(select(['1.0.0', 'junk'], 'not a range'), []);
      assert.deepEqual(select(['1.0.0', 'junk'], '^4'), []);
      assert.deepEqual(select([], '*'), []);
    },
    'cli-major-order-and-help': () => {
      const versions = ['10.1.0', '2.0.1', 'v2.9.0+nightly', '1.3.0', '10.2.0', 'junk'];
      expectCli(['--max-per-major', ...versions], 0, '1.3.0\n2.9.0\n10.2.0\n');
      expectCli(['--reverse', '--max-per-major', ...versions], 0, '10.2.0\n2.9.0\n1.3.0\n');
      const help = cli('--help');
      assert.equal(help.status, 0);
      assert.match(help.stdout, /--max-per-major\b/);
    },
    'cli-range-intersection': () => {
      const versions = ['0.9.0', '1.7.0', '1.8.0', '1.10.0', '2.1.0', '2.3.0', '2.9.0', '2.9.1', '4.0.0'];
      const ranges = ['--range', '>=1.8.0 <4', '-r', '<2.9.0'];
      expectCli(['--max-per-major', ...ranges, ...versions], 0, '1.10.0\n2.3.0\n');
      expectCli(['--max-per-major', '-r', '^8', ...versions], 1, '');
    },
    'cli-normalization-options': () => {
      expectCli(['--max-per-major', '2.0.0-rc.2', '2.0.0-rc.11'], 0, '2.0.0-rc.11\n');
      expectCli(['--max-per-major', '--rtl', '--coerce', 'tag v2.4.9.7', 'build v4.8.3', 'v4.1.0'],
        0, '4.9.7\n');
      expectCli(['--max-per-major', '--loose', '--include-prerelease', '-r', '*',
        '=v2.0.1beta', 'v2.0.0', '4.0.0-rc.2', '4.0.0-rc.12'], 0, '2.0.1-beta\n4.0.0-rc.12\n');
      expectCli(['--max-per-major', '--loose', '-r', '*', '=v2.0.1beta', 'v2.0.0', '4.0.0-rc.2'],
        0, '2.0.0\n');
      expectCli(['--max-per-major', '-r', '>=4.0.0-rc.1 <4.0.0',
        '4.0.0-rc.2', '4.0.0-rc.12', '4.0.1-rc.14'], 0, '4.0.0-rc.12\n');
    },
    'cli-increment-conflict': () => {
      expectCli(['--max-per-major', '--inc', '1.4.2'], 1, '');
      expectCli(['--increment', 'minor', '1.4.2', '--max-per-major'], 1, '');
    },
    'legacy-library': () => {
      assert.equal(semver.maxSatisfying(['2.3.1', '2.4.0-rc.1', '2.2.0'], '^2'), '2.3.1');
      assert.equal(semver.maxSatisfying(['0.0.1'], '^1'), null);
      assert.equal(semver.maxSatisfying(['2.3.1'], 'not a range'), null);
    },
    'legacy-cli': () => {
      expectCli(['--reverse', '-r', '^2', '2.0.0', '2.1.0+build', '3.1.2'], 0, '2.1.0\n2.0.0\n');
      expectCli(['--increment', 'minor', '2.1.0'], 0, '2.2.0\n');
      expectCli(['-r', '^5', '1.0.0'], 1, '');
    },
  };
}

module.exports = { requirements, files, checks };
