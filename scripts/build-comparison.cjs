'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { bundleNotices, offlinePlugin } = require('./build-candidates.cjs');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'packages/workrelay/src');
const buildDir = path.join(root, '.candidate');
const version = fs.readFileSync(path.join(root, 'skills/workrelay/VERSION'), 'utf8').trim();

async function bundle(engine) {
  const result = await build({
    absWorkingDir: root,
    stdin: {
      contents: `if (process.argv[2] === 'compare') {
        require('./comparison/${engine}-entry.ts');
      } else {
        require('./cli/workrelay.ts');
      }`,
      resolveDir: source,
      sourcefile: 'comparison-entry.cjs'
    },
    platform: 'node', target: 'node22', bundle: true, minify: true, format: 'cjs',
    legalComments: 'inline', metafile: true, write: false,
    define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
    plugins: [offlinePlugin]
  });
  const notice = bundleNotices(result, engine === 'tg');
  const native = path.join(buildDir, 'common/flock.node');
  const target = path.join(buildDir, 'comparison', engine);
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(native, path.join(target, 'flock.node'));
  fs.writeFileSync(path.join(target, 'workrelay.cjs'), result.outputFiles[0].contents);
  fs.writeFileSync(path.join(target, 'NOTICE.txt'), notice);
}

async function main() {
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) throw new Error('Invalid skill version');
  await Promise.all(['ts', 'tg'].map(bundle));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
