'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const files = require('../../.candidate/common/files.cjs');

function record(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-files-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'record');
  files.savePrivate(dir, 'record', '한국어\r\n');
  return { dir, file };
}

test('duplicate JSON keys, coerced schemas and invalid Unicode are rejected before field checks', () => {
  const bad = ['{"a":1,"\\u0061":2}', '{"a":[{"key":true,"key":false}]}', '{"v":1e0}', '{"v":1.0}',
    '{"v":9007199254740992}', '"\\uD800"', '['.repeat(101) + ']'.repeat(101)];
  for (const raw of bad) assert.throws(() => files.json(raw, 'Record'), files.InvalidInput);
  const valid = '{"a":[{"a":"\\"a\\":1.0"},{"a":"🐳한글"}],"b":1}';
  assert.deepEqual(files.json(valid, 'Record'), JSON.parse(valid));
  assert.throws(() => files.slug('task\n', 'Task'));
  assert.equal(files.privateText('\t \u00a0', 'Note'), '\t \u00a0');
  assert.throws(() => files.privateText('\u0085', 'Note'));
});

test('replacement rechecks the private record and preserves bytes on failure', t => {
  const { dir, file } = record(t);
  const read = () => files.readPrivate(file, 'Record');
  const previous = read();
  assert.equal(previous, '한국어\r\n');
  const inode = fs.statSync(file).ino;
  assert.throws(() => files.savePrivate(dir, 'record', 'no'), files.RecordError);
  assert.throws(() => files.replacePrivate(file, 'other', previous.trim()), files.RecordError);
  assert.equal(read(), previous);
  files.replacePrivate(file, 'saved', previous);
  assert.notEqual(fs.statSync(file).ino, inode);
  assert.equal(read(), 'saved');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['record']);
  fs.chmodSync(file, 0o644);
  assert.throws(read, files.InvalidInput);
  fs.chmodSync(dir, 0o777);
  assert.throws(() => files.savePrivate(dir, 'second', 'no'), files.RecordError);
  assert.deepEqual(fs.readdirSync(dir), ['record']);
});

test('file exchange during open cannot substitute data even with matching modes', t => {
  const { file } = record(t);
  const open = fs.openSync;
  let swapped = false;
  t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file && !swapped) {
      swapped = true;
      fs.renameSync(file, file + '.old');
      fs.writeFileSync(file, 'other', { mode: 0o600 });
    }
    return open(name, ...args);
  });
  assert.throws(() => files.readPrivate(file, 'Record'), files.InvalidInput);
  assert.equal(swapped, true);
});
