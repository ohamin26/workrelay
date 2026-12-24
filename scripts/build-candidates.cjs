'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const { build } = require('esbuild');

const { inputs, readLock, record } = require('./build-receipt.cjs');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'packages/workrelay/src');

function bundleNotices(result) {
  for (const output of Object.values(result.metafile.outputs)) {
    const unresolved = output.imports.filter(m => !isBuiltin(m.path));
    if (unresolved.length) throw new Error('Unexpected external module ' + JSON.stringify(unresolved));
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (bytesInOutput && /(^|[\\/])node_modules[\\/]/.test(file)) {
        throw new Error('Unexpected bundled dependency ' + file);
      }
    }
  }
  return 'No bundled third-party modules.\n';
}

async function bundle(directory, entry, { snapshot, lock }) {
  const result = await build({
    absWorkingDir: root, ...entry,
    platform: 'node', target: 'node22', bundle: true, minify: true, format: 'cjs',
    legalComments: 'inline', metafile: true, write: false,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(snapshot.skillVersion) },
  });
  const notice = bundleNotices(result);
  const out = path.join(root, '.candidate', directory);
  fs.mkdirSync(out, { recursive: true });
  if (directory !== 'direct') {
    fs.writeFileSync(path.join(out, 'flock.node'), lock['flock.node']);
  }
  fs.writeFileSync(path.join(out, 'workrelay.cjs'), result.outputFiles[0].contents);
  fs.writeFileSync(path.join(out, 'NOTICE.txt'), notice);
  record(out, directory, snapshot, {
    'workrelay.cjs': result.outputFiles[0].contents, 'NOTICE.txt': notice,
    ...(directory === 'direct' ? lock : { 'flock.node': lock['flock.node'] }),
  });
}

async function main() {
  const snapshot = inputs();
  const version = snapshot.skillVersion;
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) throw new Error('Invalid skill version');
  const context = { snapshot, lock: readLock(path.join(root, '.candidate/common'), snapshot) };
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--comparison') {
    // The regression harness shares the CLI but must never ship in the installed runtime.
    return bundle('comparison/ts', { stdin: {
      contents: "if (process.argv[2] === 'compare') require('./comparison/experiment.ts'); else require('./cli/workrelay.ts');",
      resolveDir: source, sourcefile: 'comparison-entry.cjs'
    } }, context);
  }
  if (args.length && (args.length !== 1 || args[0] !== '--qualification')) {
    throw new Error('Usage: node scripts/build-candidates.cjs [--qualification|--comparison]');
  }
  const qualification = bundle('qualification', { entryPoints: [path.join(source, 'cli/workrelay.ts')] }, context);
  if (args.length) return qualification;
  await Promise.all([qualification, bundle('direct', { entryPoints: [path.join(source, 'feasibility/direct.ts')] }, context)]);
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { bundleNotices };
