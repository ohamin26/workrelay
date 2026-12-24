'use strict';

const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { buildSync } = require('esbuild');

const root = resolve(__dirname, '..');
const version = readFileSync(resolve(root, 'skills/workrelay/VERSION'), 'utf8').trim();
if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(version)) throw Error('Invalid skill version');
buildSync({
  absWorkingDir: root,
  entryPoints: {
    workrelay: 'packages/workrelay/src/cli/workrelay.ts',
    journal: 'packages/workrelay/src/storage/journal.ts',
    files: 'packages/workrelay/src/storage/files.ts',
  },
  platform: 'node', target: 'node22', format: 'cjs', bundle: true,
  define: { WORKRELAY_BUILD_VERSION: JSON.stringify(version) },
  outdir: '.candidate/common', outExtension: { '.js': '.cjs' },
});
