'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const root = path.resolve(__dirname, '..');

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function read(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error('Expected regular build input: ' + file);
  return fs.readFileSync(file);
}

// Bind repository inputs and target, independently of checkout path, mtimes
// and file modes. This local consistency record is not a release signature.
function inputs() {
  const files = {};
  function collect(name) {
    const file = path.join(root, name);
    if (fs.lstatSync(file).isDirectory()) {
      for (const child of fs.readdirSync(file).sort()) collect(name + '/' + child);
    } else {
      files[name] = digest(read(file));
    }
  }
  for (const name of [
    'package.json', 'package-lock.json', 'tsconfig.json',
    'packages/workrelay/package.json', 'packages/workrelay/src', 'packages/workrelay/native',
    'packages/workrelay/bin/workrelay.cjs', 'skills/workrelay/VERSION',
    'scripts/build-lock.cjs', 'scripts/build-candidates.cjs', 'scripts/build-receipt.cjs',
  ]) collect(name);
  return {
    platform: process.platform, arch: process.arch,
    skillVersion: read(path.join(root, 'skills/workrelay/VERSION')).toString().trim(),
    npmVersion: JSON.parse(read(path.join(root, 'packages/workrelay/package.json'))).version,
    files,
  };
}

function receipt(engine, source, contents) {
  const outputs = {};
  for (const [name, bytes] of Object.entries(contents)) outputs[name] = digest(bytes);
  return { format: 1, engine, source, outputs };
}

function check(actual, expected) {
  if (!isDeepStrictEqual(actual, expected)) throw new Error('Mismatched build receipt. Run npm run build.');
}

function record(directory, engine, source, contents) {
  check(inputs(), source);
  fs.writeFileSync(path.join(directory, 'build.json'), JSON.stringify(receipt(engine, source, contents)) + '\n');
}

function verify(directory, engine, source, contents) {
  const stored = JSON.parse(read(path.join(directory, 'build.json')));
  check(stored, receipt(engine, source, contents));
}

function readLock(directory, source) {
  const lock = { 'flock.node': read(path.join(directory, 'flock.node')), 'lock.cjs': read(path.join(directory, 'lock.cjs')) };
  verify(directory, 'common', source, lock);
  return lock;
}

function verifyPrebuild(directory, source, binding) {
  verify(directory, 'native', source, { 'flock.node': read(binding) });
}

function checkBinding(file) {
  try {
    const lock = require(file);
    if (typeof lock.tryExclusiveLock !== 'function' || typeof lock.processGroupCallsDenied !== 'function') {
      throw new Error('Missing lock or isolation probe');
    }
  } catch {
    throw new Error('Invalid native lock module for this platform and architecture. Rebuild the runtime.');
  }
}

function verifyStaged(directory, engine, stage, manifest) {
  const runtime = path.join(stage, 'skills/workrelay/runtime');
  const source = inputs();
  if (manifest) check(digest(manifest), source.files['packages/workrelay/package.json']);
  check(digest(read(path.join(stage, 'bin/workrelay.cjs'))), source.files['packages/workrelay/bin/workrelay.cjs']);
  if (engine === 'qualification') {
    check(read(path.join(runtime, '..', 'VERSION')).toString().trim(), source.skillVersion);
  }
  const names = ['workrelay.cjs', 'flock.node', 'NOTICE.txt'];
  if (engine === 'direct') names.push('lock.cjs');
  verify(directory, engine, source, Object.fromEntries(names.map(name => [name, read(path.join(runtime, name))])));
  checkBinding(path.join(runtime, 'flock.node'));
  return source;
}

module.exports = { inputs, record, readLock, verifyStaged, verifyPrebuild, checkBinding };
