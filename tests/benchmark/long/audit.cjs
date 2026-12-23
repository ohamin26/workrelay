'use strict';

// Additional, non-feedback checks. Run only in an offline sandbox on retained local workspaces.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { validate } = require('./report.cjs');

function audit(work) {
  const checks = {};
  const group = (major, ...versions) => ({ major, versions });
  function run(args) {
    return spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + work, ...args],
      { cwd: work, env: {}, timeout: 6000, killSignal: 'SIGKILL', encoding: 'utf8' });
  }
  function add(name, check) {
    try { check(); checks[name] = true; } catch { checks[name] = false; }
  }
  function api(test) {
    const code = "const {releasePlan:plan}=require('.'), assert=require('node:assert/strict');" +
      "const input=['2.0.0','2.3.0-rc.1','2.1.0'];" + test;
    assert.equal(run(['-e', code]).status, 0);
  }
  function cli(args, expected) {
    const result = run(['bin/semver.js', ...args]);
    if (expected === null) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
    } else {
      assert.equal(result.status, 0);
      assert.deepEqual(JSON.parse(result.stdout), expected);
    }
  }
  add('api-undefined', () => api(
    "assert.deepEqual(plan(input,'*',{includePrerelease:true,perMajor:undefined,preferStable:undefined})," +
    "[{major:2,versions:['2.1.0','2.0.0']}])"));
  add('api-types', () => api(
    "for (const value of [false,null,1.5,-2,Infinity,NaN]) assert.throws(()=>plan(input,'*',{perMajor:value}),TypeError);" +
    "for (const value of ['false',0,1,{}]) assert.throws(()=>plan(input,'*',{preferStable:value}),TypeError)"));
  add('api-frozen', () => api(
    "const opts=Object.freeze({includePrerelease:true,perMajor:1,preferStable:false});" +
    "assert.deepEqual(plan(Object.freeze(input),'*',opts),[{major:2,versions:['2.3.0-rc.1']}])"));
  add('api-ties', () => api(
    "assert.deepEqual(plan(['v10.0.0+x','2.9.1-rc.2','10.0.0+y','2.9.1-rc.12','10.1.0-rc','2.7.0']," +
    "'*',{includePrerelease:true}),[{major:2,versions:['2.7.0','2.9.1-rc.12']}," +
    "{major:10,versions:['v10.0.0+x','10.0.0+y']}])"));
  const versions = ['2.1.0-rc.11', '2.0.0', '2.1.0-rc.1', '10.0.0-rc.1', '10.0.0-rc.10'];
  add('cli-ranges', () => cli(['--release-plan', '-p', '--prefer-stable', '--per-major=1',
    '-r', '>=2.0.0', '-r', '<10', '1.0.0', '12.1.0', ...versions.slice(0, 3)], [group(2, '2.0.0')]));
  add('cli-reverse', () => cli(['--release-plan', '--reverse', '--no-prefer-stable', ...versions],
    [group(10, '10.0.0-rc.10', '10.0.0-rc.1'), group(2, '2.1.0-rc.11', '2.1.0-rc.1')]));
  add('cli-limits', () => {
    for (const suffix of [[], ['-1'], ['9007199254740992']]) {
      cli(['--release-plan', '1.0.0', '--per-major', ...suffix], null);
    }
  });
  add('cli-legacy', () => {
    for (const option of ['--per-major=2', '--no-prefer-stable', '--prefer-stable']) cli(['1.0.0', option], null);
  });
  return checks;
}

function main(base, file) {
  const rows = validate(fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  for (const row of rows) {
    const { wave, arm } = row;
    const work = path.resolve(base, wave + arm, 'work');
    const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim();
    const sha = row.checks.at(-1)?.sha ?? null;
    let checks = null;
    if (row.status === 'complete') {
      assert.equal(git('rev-parse', 'HEAD'), sha);
      assert.equal(git('status', '--porcelain'), '');
      checks = audit(work);
    }
    console.log(JSON.stringify({ wave, arm, sha, checks }));
  }
}

if (require.main === module) main(...process.argv.slice(2));
module.exports = { audit };
