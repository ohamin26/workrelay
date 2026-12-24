'use strict';

const assert = require('node:assert/strict');

const schedule = Array.from({length:6}, (_, index) =>
  (index % 2 ? ['RS','TS','T','R'] : ['R','T','TS','RS']).map((arm,i) => ({wave:index+1,order:i+1,arm}))).flat();
const elapsed = (end, start) => Number(end - start) / 1e6;

function accounting(marks) {
  let modelStart, verifyStart, modelNs = 0n, verifyNs = 0n;
  for (const {phase,ns} of marks) {
    const t = BigInt(ns);
    if (phase === 'turnStarted') { assert.equal(modelStart, undefined); modelStart = t; }
    if (phase === 'verifyStarted') { assert.equal(verifyStart, undefined); verifyStart = t; }
    if (phase === 'verifyFinished') {
      assert.notEqual(verifyStart, undefined);
      verifyNs += t - verifyStart;
      if (modelStart !== undefined) modelNs -= t - verifyStart;
      verifyStart = undefined;
    }
    if (phase === 'turnCompleted') {
      assert.notEqual(modelStart, undefined);
      modelNs += t - modelStart;
      modelStart = undefined;
    }
  }
  assert.ok(modelStart === undefined && verifyStart === undefined && modelNs > 0n && verifyNs > 0n);
  const feedback = marks.find(x=>x.phase === 'failureFeedbackSent');
  const next = feedback && marks.find(x=>x.phase === 'verifyRequested' && BigInt(x.ns)>BigInt(feedback.ns));
  assert.ok(next, 'Missing independently timed repair');
  return {modelMs: Math.round(Number(modelNs)/1e6), verifyMs: Math.round(Number(verifyNs)/1e6),
    repairMs: Math.round(elapsed(BigInt(next.ns),BigInt(feedback.ns)))};
}

// Reproduce the historical Ruby and TypeScript comparison from its pinned checkout.
if (require.main === module) {
  process.stderr.write('Run the historical #124 live experiment from a checkout of 6e75e1d7fe92a3b34138709376ff8e40301644f3.\n');
  process.exitCode = 64;
}

module.exports = { accounting, schedule };
