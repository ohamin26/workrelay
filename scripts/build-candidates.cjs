'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const { build } = require('esbuild');

const root = path.resolve(__dirname, '..');

function notices(inputs) {
  const modules = new Set();
  for (const [source, { bytesInOutput }] of Object.entries(inputs)) {
    const pkg = source.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
    if (pkg && bytesInOutput) modules.add(pkg);
  }
  return [...modules].sort().map(dir => {
    const folder = path.join(root, dir);
    const { name, version, license } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json')));
    const files = fs.readdirSync(folder).sort().filter(n => /^(license|notice)(\.(md|txt))?$/i.test(n));
    // These two MIT packages omit the text in npm. The checked-in copies
    // correspond to their published gitHead revisions (see notices/README).
    const fallback = path.join(__dirname, 'notices', name.replace(/^@/, '').replace('/', '-') + '-' + version + '.txt');
    if (!files.length && !fs.existsSync(fallback)) throw new Error('Missing notice for ' + name);
    const sources = files.length ? files.map(n => path.join(folder, n)) : [fallback];
    return [name + '@' + version + ' (' + license + ')', ...sources.map(p => fs.readFileSync(p, 'utf8'))].join('\n');
  });
}

const offlinePlugin = {
  name: 'offline-only',
  setup(builder) {
    builder.onResolve({ filter: /^ws$/ }, () => ({ path: 'ws', namespace: 'offline' }));
    builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
      contents: 'throw Error("Remote WebSocket transport disabled for WorkRelay probes")'
    }));
  }
};

function bundleNotices(result, usesGraph) {
  const [output] = Object.values(result.metafile.outputs);
  const unresolved = output.imports.filter(m => !isBuiltin(m.path));
  if (unresolved.length) throw new Error('Unexpected external module ' + JSON.stringify(unresolved));
  const inventory = notices(output.inputs);
  if ((!usesGraph && inventory.length) ||
      (usesGraph && !inventory.some(m => m.startsWith('@langchain/langgraph@')))) {
    throw new Error('Expected separate dependency graphs for the two candidates');
  }
  return inventory.join('\n') || 'No bundled third-party modules.\n';
}

async function bundle(engine) {
  const out = path.join(root, '.candidate', engine);
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['packages/workrelay/src/feasibility/' + engine + '.ts'],
    platform: 'node', target: 'node22', bundle: true, minify: true, format: 'cjs',
    legalComments: 'inline', metafile: true, write: false,
    // The offline probe never uses the optional remote tracing transport.
    plugins: [offlinePlugin]
  });
  const notice = bundleNotices(result, engine === 'graph');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'workrelay.cjs'), result.outputFiles[0].contents);
  fs.writeFileSync(path.join(out, 'NOTICE.txt'), notice);
}

async function qualification() {
  const version = fs.readFileSync(path.join(root, 'skills/workrelay/VERSION'), 'utf8').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) throw new Error('Invalid skill version');
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['packages/workrelay/src/cli/workrelay.ts'],
    platform: 'node', target: 'node22', bundle: true, minify: true, format: 'cjs',
    legalComments: 'inline', metafile: true, write: false,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
  });
  const notice = bundleNotices(result, false);
  const directory = path.join(root, '.candidate', 'qualification');
  fs.mkdirSync(directory, { recursive: true });
  fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(directory, 'flock.node'));
  fs.writeFileSync(path.join(directory, 'workrelay.cjs'), result.outputFiles[0].contents);
  fs.writeFileSync(path.join(directory, 'NOTICE.txt'), notice);
}

async function main() {
  const flags = process.argv.slice(2);
  if (flags.length === 0) await Promise.all([bundle('direct'), bundle('graph'), qualification()]);
  else if (flags.length === 1 && flags[0] === '--qualification') await qualification();
  else throw new Error('Usage: node scripts/build-candidates.cjs [--qualification]');
}

if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { offlinePlugin, bundleNotices };
