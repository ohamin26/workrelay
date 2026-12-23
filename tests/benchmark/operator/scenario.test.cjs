'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { permitted } = require('./run.cjs');
const { request } = require('./scenario.cjs');
const { invoke, events } = require('./desk.cjs');

test('only an explicit operator action advances a paused trial', () => {
  const start = { action: 'start', status: 'completed' };
  const pause = { action: 'change', status: 'interrupted' };
  assert.equal(permitted([], 'start'), true);
  assert.equal(permitted([], 'help'), false);
  assert.equal(permitted([start], 'change'), true);
  assert.equal(permitted([start], 'resume'), false);
  assert.equal(permitted([start, pause], 'change'), false);
  assert.equal(permitted([start, pause], 'help'), false);
  assert.equal(permitted([start, pause], 'resume'), true);
  assert.equal(permitted([start, pause, { action: 'resume', status: 'completed' }], 'help'), true);
});

test('A and B have no WorkRelay state, diagnostics or retry instruction from a controller', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'operator-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const arm of ['A', 'B']) {
    for (const verb of ['intake', 'revise', 'save', 'recover']) assert.throws(() => invoke(dir, arm, verb));
    for (const action of ['start', 'change', 'resume']) {
      assert.doesNotMatch(request(arm, action, 'continue'), /WorkRelay|handoff_ready|stalePolicy/);
    }
    assert.equal(request(arm, 'help', 'my reply'), 'my reply');
  }
  assert.deepEqual(events(dir), []);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('all participants can perform their own checks, commits and PR commands', () => {
  for (const arm of 'ABC') {
    const prompt = request(arm, 'resume', 'Resume');
    for (const command of ['git -C work', 'desk.cjs verify', 'desk.cjs list', 'desk.cjs create']) {
      assert.ok(prompt.includes(command));
    }
    assert.ok(request(arm, 'change').includes('node readiness.cjs'));
  }
  assert.ok(request('C', 'resume', 'Resume').includes('desk.cjs recover'));
});
