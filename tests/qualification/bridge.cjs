'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.candidate/qualification/workrelay-bridge.cjs');

function buildBridge(outfile = output) {
  const { build } = require('esbuild');
  const directory = path.dirname(outfile);
  const source = path.join(root, 'packages/workrelay/src/supervisor/run.ts');
  const host = path.join(__dirname, 'bridge-host.ts');
  const version = fs.readFileSync(path.join(root, 'skills/workrelay/VERSION'), 'utf8').trim();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(root, '.candidate/common/flock.node'), path.join(directory, 'flock.node'));
  return build({
    absWorkingDir: root, entryPoints: [path.join(__dirname, 'bridge-runtime.ts')],
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
    plugins: [{
      name: 'qualification-host',
      setup(builder) {
        builder.onResolve({ filter: /^\.\.\/providers\/(?:agent|validator|witness)\.js$/ }, args => {
          if (args.importer === source) return { path: host };
        });
      },
    }],
  }).then(() => {
    fs.chmodSync(outfile, 0o700);
    return outfile;
  });
}

if (require.main === module) {
  if (process.argv[2] === '--build' && process.argv.length === 3) {
    buildBridge().then(console.log).catch(error => { console.error(error.message); process.exitCode = 1; });
  } else {
    const filename = process.env.WORKRELAY_QUALIFICATION_BRIDGE_BUNDLE || output;
    if (!path.isAbsolute(filename) || !fs.existsSync(filename)) {
      throw new Error('Run node tests/qualification/bridge.cjs --build before collecting qualification samples.');
    }
    process.argv[1] = filename;
    require(filename);
  }
}
module.exports = { buildBridge };
