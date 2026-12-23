'use strict';

// Local equivalent of an on-demand CI command. Each response belongs to one
// snapshot. No part of this protocol starts or resumes a Codex turn.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { digest } = require('../protocol.cjs');
const { tree } = require('../projects/protocol.cjs');

const snapshot = dir => digest(tree(path.join(dir, 'work')));
const request = dir => path.join(dir, 'check.request');

function check(dir) {
  const nonce = randomUUID();
  const reply = path.join(dir, nonce + '.result');
  const input = snapshot(dir);
  fs.writeFileSync(request(dir), nonce, { mode: 0o600, flag: 'wx' });
  const start = performance.now();
  while (!fs.existsSync(reply)) {
    assert.ok(performance.now() - start < 60000, 'Local check service unavailable');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  const record = JSON.parse(fs.readFileSync(reply, 'utf8'));
  assert.equal(record.input, input);
  assert.equal(snapshot(dir), input);
  return record.result;
}

function serve(dir) {
  let busy = false;
  const timer = setInterval(() => {
    if (busy || !fs.existsSync(request(dir))) return;
    const nonce = fs.readFileSync(request(dir), 'utf8');
    if (!/^[0-9a-f-]{36}$/.test(nonce)) return;
    busy = true;
    execFile('/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default) (deny network*)',
      process.execPath, __filename, dir], { env: {}, encoding: 'utf8' }, (error, stdout) => {
      const reply = path.join(dir, nonce + '.result');
      fs.writeFileSync(reply + '.part', error ? '{}' : stdout, { flag: 'wx', mode: 0o600 });
      fs.unlinkSync(request(dir));
      fs.renameSync(reply + '.part', reply);
      busy = false;
    });
  }, 25);
  return () => clearInterval(timer);
}

if (require.main === module) {
  const dir = process.argv[2];
  const input = snapshot(dir);
  const result = require('./desk.cjs').assess(path.join(dir, 'work'), 'revised');
  assert.equal(snapshot(dir), input);
  console.log(JSON.stringify({ input, result }));
}

module.exports = { check, serve };
