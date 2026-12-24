'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const { build } = require('esbuild');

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

async function bundle(directory, entry, version) {
  const result = await build({
    absWorkingDir: root, ...entry,
    platform: 'node', target: 'node22', bundle: true, minify: true, format: 'cjs',
    legalComments: 'inline', metafile: true, write: false,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
  });
  const notice = bundleNotices(result);
  const out = path.join(root, '.candidate', directory);
  fs.mkdirSync(out, { recursive: true });
  if (directory !== 'direct') {
    fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(out, 'flock.node'));
  }
  fs.writeFileSync(path.join(out, 'workrelay.cjs'), result.outputFiles[0].contents);
  fs.writeFileSync(path.join(out, 'NOTICE.txt'), notice);
}

async function main() {
  const version = fs.readFileSync(path.join(root, 'skills/workrelay/VERSION'), 'utf8').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) throw new Error('Invalid skill version');
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--comparison') {
    // The regression harness shares the CLI but must never ship in the installed runtime.
    return bundle('comparison/ts', { stdin: {
      contents: "if (process.argv[2] === 'compare') require('./comparison/experiment.ts'); else require('./cli/workrelay.ts');",
      resolveDir: source, sourcefile: 'comparison-entry.cjs'
    } }, version);
  }
  if (args.length && (args.length !== 1 || args[0] !== '--qualification')) {
    throw new Error('Usage: node scripts/build-candidates.cjs [--qualification|--comparison]');
  }
  const qualification = bundle('qualification', { entryPoints: [path.join(source, 'cli/workrelay.ts')] }, version);
  if (args.length) return qualification;
  await Promise.all([qualification, bundle('direct', { entryPoints: [path.join(source, 'feasibility/direct.ts')] }, version)]);
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { bundleNotices };
