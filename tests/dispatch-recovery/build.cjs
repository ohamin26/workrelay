'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { buildSync, version: esbuildVersion } = require('esbuild');

const root = resolve(__dirname, '../..');
const baseline = 'd202e87354e4d534cce1b40feb8de1abff86c13a';
const sources = 'packages/workrelay/src';
const native = 'packages/workrelay/native/flock.c';
const versionFile = 'skills/workrelay/VERSION';

function replaceOnce(source, anchor, replacement) {
  assert.equal(source.split(anchor).length, 2, 'Expected one benchmark hook at ' + anchor);
  return source.replace(anchor, () => replacement);
}

function instrument(source) {
  const delivery = /^(async function deliver\(ctx: Control, worker: Worker[^\n]*\{)$/gm;
  assert.equal([...source.matchAll(delivery)].length, 1, 'Expected one delivery entry');
  source = source.replace(delivery, '$1\n  benchDeliveryEntries++;');
  const save = 'savePrivate(records, file, line({attempt:attempt.id, result:turn.result, revision}));';
  source = replaceOnce(source, save, save + "\n    benchStop('turn-saved');");
  const done = 'return {result, revision:evidence.revision};';
  source = replaceOnce(source, done, 'benchFinish();\n  ' + done);
  return `import { readFileSync } from 'node:fs';
let benchDeliveryEntries = 0;
${source}

function benchStop(phase: string) {
  if (process.argv[3] === 'run' && present('.workrelay-dispatch-bench') &&
      readFileSync('.workrelay-dispatch-bench', 'utf8') === phase) {
    process.kill(process.pid, 'SIGKILL');
  }
}

function benchFinish() {
  benchStop('turn-confirmed');
  if (process.argv[3] === 'resume' && present('.workrelay-dispatch-bench')) {
    process.stderr.write('workrelay-dispatch-bench-reentry=' + benchDeliveryEntries + '\\n');
  }
}
`;
}

function bundle(tree, outfile) {
  const file = join(tree, sources, 'supervisor/run.ts');
  fs.writeFileSync(file, instrument(fs.readFileSync(file, 'utf8')));
  const version = fs.readFileSync(join(tree, versionFile), 'utf8').trim();
  buildSync({
    absWorkingDir: tree,
    entryPoints: [join(tree, sources, 'cli/workrelay.ts')],
    outfile, bundle: true, platform: 'node', target: 'node22', format: 'cjs',
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
  });
  const bytes = fs.readFileSync(outfile);
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

function build(destination) {
  fs.mkdirSync(destination);
  const scratch = fs.mkdtempSync(join(tmpdir(), 'wr-dispatch-build-'));
  try {
    const old = join(scratch, 'before');
    const current = join(scratch, 'after');
    fs.mkdirSync(old);
    const archive = execFileSync('git', ['archive', baseline, sources, native, versionFile], { cwd: root });
    execFileSync('tar', ['-xf', '-', '-C', old], { input: archive });
    fs.mkdirSync(join(current, dirname(sources)), { recursive: true });
    fs.cpSync(join(root, sources), join(current, sources), { recursive: true });
    fs.mkdirSync(join(current, dirname(versionFile)), { recursive: true });
    fs.copyFileSync(join(root, versionFile), join(current, versionFile));
    assert.deepEqual(fs.readFileSync(join(old, native)), fs.readFileSync(join(root, native)));
    assert.deepEqual(fs.readFileSync(join(old, versionFile)), fs.readFileSync(join(current, versionFile)));
    const bundles = {
      before: bundle(old, join(destination, 'before.cjs')),
      after: bundle(current, join(destination, 'after.cjs')),
    };
    // The mixed-version runs resume only after the initial worker has finished.
    for (const [first, second] of [['before', 'after'], ['after', 'before']]) {
      fs.writeFileSync(join(destination, first + '-to-' + second + '.cjs'),
        `require(process.argv[3] === 'resume' ? './${second}.cjs' : './${first}.cjs');\n`);
    }
    fs.copyFileSync(join(root, native), join(destination, 'flock.c'));
    for (const file of ['integration-double.cjs', 'integration-fixture.cjs']) {
      fs.copyFileSync(join(root, 'tests/supervision', file), join(destination, file));
    }
    for (const file of ['bench.cjs', 'compile.sh']) {
      fs.copyFileSync(join(__dirname, file), join(destination, file));
    }
    const manifest = { baseline, esbuild: esbuildVersion, bundles };
    fs.writeFileSync(join(destination, 'build.json'), JSON.stringify(manifest, null, 2) + '\n');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (require.main === module) {
  assert.equal(process.argv.length, 3, 'Usage: node build.cjs NEW_RUNTIME_DIRECTORY');
  build(resolve(process.argv[2]));
}
