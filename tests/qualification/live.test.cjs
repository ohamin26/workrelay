'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {accounting, schedule} = require('./live.cjs');

test('interleaved qualification has balanced direct and supervised pairs', () => {
  assert.equal(schedule.length,24);
  for (const arm of ['R','T','RS','TS']) {
    const trials=schedule.filter(t=>t.arm===arm);
    assert.deepEqual(trials.map(t=>t.wave),[1,2,3,4,5,6]);
    assert.equal(trials.filter(t=>t.order%2===1).length,3);
  }
});

test('a nested live check is removed from model time and still counted in full', () => {
  const marks = ['turnStarted','verifyRequested','verifyStarted','verifyFinished','failureFeedbackSent',
    'turnCompleted','verifyRequested','verifyStarted','verifyFinished'].map((phase,i) =>
    ({phase,ns:String(i*1e6)}));
  assert.deepEqual(accounting(marks),{modelMs:4,verifyMs:2,repairMs:2});
  for(const omit of ['turnCompleted','failureFeedbackSent','verifyFinished']) {
    assert.throws(()=>accounting(marks.filter(m=>m.phase!==omit)));
  }
});
