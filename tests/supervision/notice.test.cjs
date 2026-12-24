'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture } = require('./cli-fixture.cjs');

const waiting = { state: 'needs_input', reason: 'approval_required', provider: 'claude',
  restarts: 0, repairs: 1, run: 'first', waitId: 'approval-one' };

test('different counters preserve a pending notice without repeating its stderr event', async t => {
  const f = await fixture(t);
  const rows = [waiting, waiting, { ...waiting, restarts: 1 }, { ...waiting, reason: 'unknown_delivery', waitId: undefined }];
  const writing = f.command('notice', f.receipt, ...rows.map(row => JSON.stringify(row)));
  assert.equal(writing.status, 0, writing.stderr);
  const notices = writing.stderr.trim().split('\n').map(row => JSON.parse(row));
  assert.equal(notices.length, 2);
  assert.equal(notices[0].reason, 'approval_required');
  assert.equal(notices[0].waitId, 'approval-one');
  assert.equal(notices[1].reason, 'unknown_delivery');
  assert.equal(Object.hasOwn(notices[1], 'waitId'), false);
  const summaries = JSON.parse(writing.stdout);
  assert.deepEqual(JSON.parse(f.status().stdout), summaries.at(-1));
  assert.equal(summaries[2].restarts, 1);
  const status = path.join(f.records, 'notice.supervisor-status.json');
  assert.equal(fs.statSync(status).mode & 0o777, 0o600);
  const inode = fs.statSync(status).ino;
  const unchanged = f.command('notice', f.receipt, JSON.stringify(rows.at(-1)));
  assert.equal(unchanged.status, 0);
  assert.equal(unchanged.stderr, '');
  assert.equal(fs.statSync(status).ino, inode);
});

test('status rejects tampering and links without modifying the record', async t => {
  const f = await fixture(t);
  const recording = f.command('notice', f.receipt, JSON.stringify(waiting));
  assert.equal(recording.status, 0, recording.stderr);
  const pathToStatus = path.join(f.records, 'notice.supervisor-status.json');
  const original = fs.readFileSync(pathToStatus, 'utf8');
  const tampered = JSON.parse(original);
  tampered.notice.waitId = 'forged-wait';
  const raw = JSON.stringify(tampered) + '\n';
  fs.writeFileSync(pathToStatus, raw);
  assert.equal(f.status().status, 64);
  assert.equal(fs.readFileSync(pathToStatus, 'utf8'), raw);
  fs.writeFileSync(pathToStatus, original);
  const link = path.join(f.records, 'status-alias');
  fs.linkSync(pathToStatus, link);
  assert.equal(f.status().status, 64);
  fs.unlinkSync(pathToStatus);
  fs.symlinkSync(link, pathToStatus);
  assert.equal(f.status().status, 64);
  assert.equal(fs.readFileSync(link, 'utf8'), original);
});
