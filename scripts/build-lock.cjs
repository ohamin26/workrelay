'use strict';

const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { buildSync } = require('esbuild');

const { inputs, record } = require('./build-receipt.cjs');
const platform = process.platform;
if (platform !== 'darwin' && platform !== 'linux') {
  throw new Error('The WorkRelay lock binding requires macOS or Linux.');
}

const root = resolve(__dirname, '..');
const output = join(root, '.candidate', 'common');
const headerCandidates = process.env.WORKRELAY_NODE_INCLUDE
  ? [process.env.WORKRELAY_NODE_INCLUDE]
  : [
      resolve(dirname(process.execPath), '..', 'include', 'node'),
      '/usr/local/include/node',
      '/usr/include/node',
    ];
const include = headerCandidates.find((directory) => existsSync(join(directory, 'node_api.h')));
if (!include) {
  throw new Error('Cannot find node_api.h. Set WORKRELAY_NODE_INCLUDE to the Node.js headers directory.');
}

const source = inputs();
mkdirSync(output, { recursive: true });
const staging = mkdtempSync(join(output, '.lock-build-'));
try {
  const platformFlags = platform === 'darwin'
    ? ['-bundle', '-undefined', 'dynamic_lookup', '-arch', process.arch === 'x64' ? 'x86_64' : process.arch]
    : ['-shared'];
  const result = spawnSync(process.env.CC || 'cc', [
    '-O2', '-Wall', '-Wextra', '-Werror', '-fPIC', ...platformFlags,
    '-I', include, '-o', join(staging, 'flock.node'), join(root, 'packages/workrelay/native/flock.c'),
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Cannot build the WorkRelay lock binding (compiler exit ${result.status ?? result.signal}).`);
  }

  buildSync({
    entryPoints: [join(root, 'packages/workrelay/src/storage/lock.ts')],
    target: 'node22',
    platform: 'node',
    format: 'cjs',
    bundle: true,
    outfile: join(staging, 'lock.cjs'),
  });
  record(staging, 'common', source, {
    'flock.node': readFileSync(join(staging, 'flock.node')), 'lock.cjs': readFileSync(join(staging, 'lock.cjs')),
  });
  for (const file of ['flock.node', 'lock.cjs', 'build.json']) renameSync(join(staging, file), join(output, file));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
