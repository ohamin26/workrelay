'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '../..');
const fixture = fs.realpathSync(path.join(root, 'tests/benchmark'));
const codexVersion = 'codex-cli 0.179.0';
const unsupported = 'The benchmark needs a supported isolated live host';

function contains(dir, entry) {
  const relative = path.relative(dir, entry);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

function inputs(work, executable) {
  const workspace = fs.realpathSync(work);
  const node = fs.realpathSync(executable);
  fs.accessSync(node, fs.constants.X_OK);
  assert.ok(fs.statSync(node).isFile(), 'The benchmark needs a Node executable');
  const semver = fs.realpathSync(path.join(path.dirname(node), '../lib/node_modules/npm/node_modules/semver'));
  const check = fs.realpathSync(path.join(fixture, 'recovery/check.cjs'));
  assert.ok(contains(fixture, check), 'The benchmark check must use its fixed source path');
  const resources = [fixture, semver];
  for (const resource of resources) {
    assert.ok(!contains(resource, workspace) && !contains(workspace, resource),
      'The benchmark workspace and trusted validator resources must be separate');
  }
  return { workspace, node, check, resources };
}

async function withRuntime(action) {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-benchmark-snapshot-')));
  const bundle = path.join(temporary, 'snapshot.cjs');
  try {
    fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(temporary, 'flock.node'));
    buildSync({
      absWorkingDir: root,
      stdin: { resolveDir: root, loader: 'ts', contents: `
        export { ManagedProcess } from './packages/workrelay/src/providers/process.ts';
        export { VerificationSnapshot } from './packages/workrelay/src/providers/snapshot.ts';
        export { isolationAvailable, runIsolated } from './packages/workrelay/src/providers/isolation.ts';
      ` },
      platform: 'node', format: 'cjs', target: 'node22', bundle: true, outfile: bundle,
    });
    return await action(require(bundle));
  } finally {
    delete require.cache[bundle];
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

async function execute(input, preflight, { ManagedProcess, VerificationSnapshot, isolationAvailable, runIsolated }) {
  const { workspace, node, check, resources } = input;
  const runner = new ManagedProcess(workspace, 90);
  const candidate = new VerificationSnapshot(workspace, runner);
  if (preflight) {
    assert.ok(await isolationAvailable(node) && await candidate.supported(), unsupported);
    const version = await runner.call(['codex', '--version'], '', { cwd: workspace });
    assert.ok(version.code === 0 && version.signal === null && version.stdout.trim() === codexVersion, unsupported);
    return;
  }

  const start = performance.now();
  let ready;
  let finished;
  const report = await candidate.with(async copy => {
    ready = performance.now();
    const result = await runIsolated(new ManagedProcess(copy, 90), [node, check, copy], '', copy, resources);
    if (result.code !== 0 || result.signal !== null) throw new Error('Independent snapshot check failed');
    finished = performance.now();
    return JSON.parse(result.stdout);
  });
  // The callback only produced a tentative report. The production snapshot
  // routine rechecks both trees before returning this data to the caller.
  assert.ok(report?.phases && typeof report.phases === 'object' && !Array.isArray(report.phases),
    'The independent snapshot check did not report its phases');
  Object.assign(report.phases, {
    snapshotPrepareMs: ready - start,
    isolatedMs: finished - ready,
    snapshotAfterMs: performance.now() - finished,
  });
  report.isolated = true;
  return report;
}

async function snapshot(work, node, { preflight = false } = {}) {
  const input = inputs(work, node);
  return withRuntime(runtime => execute(input, preflight, runtime));
}

if (require.main === module) {
  const [work, node, option, ...extra] = process.argv.slice(2);
  if (!work || !node || (option !== undefined && option !== '--preflight') || extra.length) {
    process.stderr.write('Usage: node tests/qualification/snapshot.cjs WORK NODE [--preflight]\n');
    process.exitCode = 1;
  } else {
    snapshot(work, node, { preflight: option === '--preflight' }).then(report => {
      if (report) process.stdout.write(JSON.stringify(report) + '\n');
    }, error => {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    });
  }
}

module.exports = { snapshot, withRuntime, execute, inputs };
