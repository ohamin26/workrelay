'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const lib = path.join(root, 'skills/workrelay/scripts/lib/task_context.rb');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-context-test-')));
const env = {
  PATH: process.env.PATH, HOME: tmp, LANG: 'C.UTF-8', TZ: 'UTC',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
};
let context;
before(() => {
  const candidate = path.join(tmp, 'context.cjs');
  fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(tmp, 'flock.node'));
  buildSync({
    stdin: {
      contents: "module.exports = { ...require('./context.ts'), ...require('./guidance.ts'), ...require('./regression.ts') };",
      resolveDir: path.join(root, 'packages/workrelay/src/supervisor'),
    },
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: candidate,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify('test') },
  });
  context = require(candidate);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function invoke(command, args, cwd, input = '') {
  const result = spawnSync(command, args, { env, cwd, input, encoding: 'utf8', timeout: 10_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

function ruby(source, value, workspace = tmp) {
  const output = invoke('ruby', ['-r', lib, '-e', 'payload = JSON.parse(STDIN.read)\n' + source],
    workspace, JSON.stringify(value));
  return JSON.parse(output);
}

function checkout(t) {
  const base = fs.mkdtempSync(path.join(tmp, 'checkout-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, '작업');
  fs.mkdirSync(workspace);
  const git = (...args) => invoke('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args], workspace);
  git('init', '-q');
  const write = (name, raw) => {
    const file = path.join(workspace, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, raw);
    return file;
  };
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'Synthetic fixture');
  };
  return { base, workspace, write, commit, git };
}

const request = 'Private Korean request · 한글\r\nKeep original bytes.';
const criteria = [{ outcome: 'Required result', id: 'tests', required: true, kind: 'behavior', method: 'Check report' }];
const check = { id: 'tests', status: 'fail', evidence: 'Existing regression test failed.' };
const regression = { criterion: 'tests', baseline: 'fail', candidate: 'fail', control: 'pass' };

test('provider prompt order and compaction match Ruby without changing approved inputs', () => {
  assert.deepEqual(context.features(), ['causes', 'minimal', 'diagnostics']);
  assert.deepEqual(context.features('none'), []);
  assert.deepEqual(context.features('diagnostics,causes'), ['diagnostics', 'causes']);
  for (const choice of ['', 'causes,', 'causes,causes', 'causes, minimal', 'none,causes']) {
    assert.throws(() => context.features(choice), /Unknown or repeated repair guidance/);
  }
  const notes = {
    lastRun: 'existing-run', task: 'test-task', nextAction: 'Use the recorded decision and active verification plan.',
    remaining: ['Rerun the checks'], failures: [{ approach: 'Prior repair', reason: 'Context to preserve' }],
    lastCheck: 'See the latest private verification record.', additionalRequirements: [],
    decisions: ['Retain partial work'],
  };
  const data = { notes, failures: [], criteria, request, regression };
  const original = structuredClone(data);
  for (const liveTool of [null, 'workrelay_verify', 'mcp__workrelay__verify']) {
    const result = context.prompt('recover', data, tmp, ['minimal'], liveTool ?? undefined);
    const baseline = ruby('puts JSON.generate(WorkRelayTaskContext.prompt(:recover, payload["data"], workspace: Dir.pwd, ' +
      'features: ["minimal"], live_tool: payload["tool"]))', { data, tool: liveTool });
    assert.equal(result, baseline);
    assert.equal((result.match(/WORKRELAY_DONE/g) ?? []).length, 1);
    assert.equal((result.match(/WORKRELAY_NEEDS_INPUT/g) ?? []).length, 1);
    assert.deepEqual(Object.keys(JSON.parse(result.trimEnd().split('\n').at(-1))),
      ['request', 'criteria', 'stage', 'notes']);
  }
  assert.deepEqual(data, original);
  const input = { ...data, action: 'repair', failures: [{ ...criteria[0], ...check }], recheck: 1 };
  const separate = context.forTurn('repair', input, tmp, []);
  assert.deepEqual(separate.failures, [check]);
  assert.equal(separate.regression.classification, 'detected_regression');
  assert.deepEqual(context.liveResult(input, tmp, ['minimal']), ruby(
    'puts JSON.generate(WorkRelayTaskContext.live_result(payload, workspace: Dir.pwd, features: ["minimal"]))', input,
  ));
  assert.deepEqual(context.liveResult({ ...input, action: 'provisional' }, tmp), { action: 'provisional' });
  assert.deepEqual(input.failures, [{ ...criteria[0], ...check }]);
});

test('regression guidance requires one failed criterion and validates raw observations and repair pins', () => {
  assert.equal(context.validateRegression(undefined, [check]), null);
  const proof = {
    path: 'config/report.txt', head: 'a'.repeat(40), candidateSha256: 'b'.repeat(64), controlSha256: 'c'.repeat(64),
  };
  const valid = [
    null, regression, { ...regression, baseline: 'pass' }, { ...regression, control: 'fail' },
    { ...regression, candidate: 'unknown' }, { ...regression, repair: proof },
  ];
  for (const data of valid) {
    const observation = context.validateRegression(data, [check]);
    assert.deepEqual(observation, ruby(
      'puts JSON.generate(WorkRelayRegressionEvidence.validate(payload["data"], payload["checks"]))',
      { data, checks: [check] },
    ));
    assert.deepEqual(context.regressionGuidance(observation), ruby(
      'puts JSON.generate(WorkRelayRegressionEvidence.guidance(payload["data"], payload["checks"]))',
      { data, checks: [check] },
    ));
  }
  const invalid = [
    { ...regression, repair: null }, { ...regression, extra: 1 }, { ...regression, control: 'no-check' },
    { ...regression, criterion: '../test' }, { ...regression, repair: { ...proof, head: 'HEAD' } },
    { ...regression, repair: { ...proof, controlSha256: proof.candidateSha256 } },
    { ...regression, repair: { ...proof, path: 'config/api-token.txt' } },
    { ...regression, repair: { ...proof, path: '../report.txt' } },
  ];
  for (const data of invalid) assert.throws(() => context.validateRegression(data, [check]), /Invalid regression/);
  for (const checks of [[], [check, check], [{ ...check, status: 'unverified' }]]) {
    assert.throws(() => context.validateRegression(regression, checks), /Invalid regression/);
  }
});

test('guidance uses bounded read-only Git metadata and omits private paths and diagnostics', t => {
  const repo = checkout(t);
  const name = 'config/defaults.json';
  repo.write(name, '{"original":true}\n');
  repo.write('config/api-token.txt', 'SYNTHETIC_PRIVATE_VALUE');
  repo.write('config/réglage.txt', 'original\n');
  repo.commit();
  const helper = path.join(repo.base, 'helper.sh');
  fs.writeFileSync(helper, '#!/bin/sh\nprintf ran > "$0.ran"\ncat\n', { mode: 0o700 });
  repo.git('config', 'core.fsmonitor', helper);
  repo.git('config', 'filter.example.clean', helper);
  repo.write('.gitattributes', '*.json filter=example\n');
  const original = '{"changed":true,"differentSize":true}\n';
  const current = repo.write(name, original);
  repo.write('config/api-token.txt', 'SYNTHETIC_PRIVATE_VALUE_CHANGED');
  repo.write('config/réglage.txt', 'another value\n');
  const data = {
    criteria: ['policy', 'report', 'scope'].map(id => ({ id })),
    request,
    notes: { lastRun: 'prior-run', lastCheck: 'PRIVATE_NOTES', failures: [{ reason: 'PRIVATE_NOTES' }] },
    failures: [
      { id: 'policy', status: 'fail', evidence: 'Inspect ' + name + '. PRIVATE_EVIDENCE.' },
      { id: 'report', status: 'fail', evidence: 'Behavior differs.' },
    ],
  };
  const verify = selected => {
    const actual = context.buildGuidance(data, repo.workspace, selected);
    const baseline = ruby('puts JSON.generate(WorkRelayRepairGuidance.build(payload.fetch("data"), ' +
      'workspace: Dir.pwd, features: payload.fetch("features")))', { data, features: selected }, repo.workspace);
    assert.deepEqual(actual, baseline);
    assert.doesNotMatch(JSON.stringify(actual), /api-token|réglage|PRIVATE|Private Korean/);
    return actual;
  };
  const full = verify(context.features());
  assert.deepEqual(full.causes.map(cause => [cause.inspectFirst, cause.mentionedBy]), [[name, ['policy']]]);
  assert.deepEqual(full.diagnostics, {
    failedCriteria: ['policy', 'report'], lastRun: 'prior-run', priorFailedApproaches: 1,
    trackedPaths: [{ path: name, worktree: 'metadataChanged' }],
  });
  for (const feature of context.FEATURES) assert.deepEqual(verify([feature]), { [feature]: full[feature] });
  assert.deepEqual(verify([]), {});
  for (const evidence of [null, name + '.backup', 'other/' + name, 'prefix-' + name]) {
    const variation = { ...data, failures: [{ ...data.failures[0], evidence }, data.failures[1]] };
    assert.deepEqual(context.buildGuidance(variation, repo.workspace, ['causes']), {});
  }
  assert.equal(fs.existsSync(helper + '.ran'), false);
  assert.equal(fs.readFileSync(current, 'utf8'), original);

  repo.git('-c', 'core.fsmonitor=false', 'config', '--unset', 'core.fsmonitor');
  repo.git('config', '--unset', 'filter.example.clean');
  repo.git('add', '--', name);
  assert.deepEqual(verify(['diagnostics']).diagnostics.trackedPaths, [{ path: name, indexStatus: 'M' }]);
  const bulk = path.join(repo.workspace, 'bulk');
  fs.mkdirSync(bulk);
  for (let index = 0; index < 1900; index++) fs.writeFileSync(path.join(bulk, 'tracked-document-' + index + '.txt'), '');
  repo.git('add', '--', 'bulk');
  const capped = verify(['causes', 'diagnostics']);
  assert.equal(capped.causes, undefined);
  assert.equal(capped.diagnostics.trackedPaths, undefined);
  assert.deepEqual(capped.diagnostics.failedCriteria, ['policy', 'report']);

  const extraFailures = Array.from({ length: 12 }, (_, index) => ({ id: 'failure-' + index, status: 'fail' }));
  assert.deepEqual(context.buildGuidance({ criteria: extraFailures, failures: extraFailures }, repo.workspace,
    ['diagnostics']).diagnostics.failedCriteria, extraFailures.slice(0, 8).map(row => row.id));
});

test('targeted repair requires the same HEAD, one unchanged control and no unrelated worktree changes', t => {
  const repo = checkout(t);
  const name = 'settings.json';
  const original = '{"mode":"valid"}';
  const modified = '{"mode":"stale"}';
  const current = repo.write(name, original);
  const other = repo.write('other.txt', 'keep');
  repo.commit();
  const head = repo.git('rev-parse', 'HEAD').trim();
  fs.writeFileSync(current, modified);
  const sha = value => createHash('sha256').update(value).digest('hex');
  const proof = { path: name, head, candidateSha256: sha(modified), controlSha256: sha(original) };
  const input = {
    criteria, action: 'repair', regression: { ...regression, repair: proof },
    failures: [{ ...check, evidence: 'Inspect ' + name + '.' }],
  };
  function live(data = input) {
    const result = context.liveResult(data, repo.workspace);
    assert.deepEqual(result, ruby('puts JSON.generate(WorkRelayTaskContext.live_result(payload, workspace: Dir.pwd))',
      data, repo.workspace));
    return result;
  }
  const confirmed = live();
  assert.equal(confirmed.verifiedRepair.reference, head + ':' + name);
  assert.equal(confirmed.verifiedRepair.path, name);
  assert.deepEqual(Object.keys(confirmed.guidance), ['diagnostics']);
  assert.equal(fs.readFileSync(current, 'utf8'), modified);
  for (const adjustment of [
    { ...input.regression, control: 'unknown' },
    { ...input.regression, repair: { ...proof, head: 'f'.repeat(40) } },
    { ...input.regression, repair: { ...proof, candidateSha256: 'f'.repeat(64) } },
    { ...input.regression, repair: { ...proof, controlSha256: 'f'.repeat(64) } },
  ]) assert.equal(live({ ...input, regression: adjustment }).verifiedRepair, undefined);
  assert.equal(live({ ...input, failures: [{ ...check, evidence: 'Another symptom' }] }).verifiedRepair, undefined);
  repo.git('add', '--', name);
  assert.equal(live().verifiedRepair, undefined);
  repo.git('restore', '--staged', '--', name);
  const untracked = repo.write('untracked.txt', 'new work');
  assert.equal(live().verifiedRepair, undefined);
  fs.unlinkSync(untracked);
  fs.writeFileSync(other, 'another worktree change');
  assert.equal(live().verifiedRepair, undefined);
  assert.equal(fs.readFileSync(current, 'utf8'), modified);
  assert.equal(fs.readFileSync(other, 'utf8'), 'another worktree change');
});
