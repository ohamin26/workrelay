'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validate } = require('../operator/report.cjs');
const { summarize } = require('./timing.cjs');

function intervals(rows, timeline) {
  assert.deepEqual(timeline.map(t => t.id), rows.map(r => r.wave + r.arm));
  return timeline.map((report, i) => {
    const { snapshot, ...summary } = summarize(report);
    const first = report.marks.find(m => m.phase === 'verifyStarted');
    const done = report.marks.find(m => m.phase === 'verifyFinished' && m.attempt === first?.attempt);
    const initialVerifyMs = first && done ? Number(BigInt(done.ns) - BigInt(first.ns)) / 1e6 : null;
    const preflightMs = rows[i].events.find(e => e.verb === 'live-preflight')?.preflightMs ?? null;
    return { id: report.id, ...summary, initialVerifyMs, preflightMs, ...snapshot };
  });
}

if (require.main === module) {
  const dir = path.resolve(__dirname, '../../../docs/benchmark');
  const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
  const rows = validate(read('segments.jsonl').trim().split('\n').map(JSON.parse));
  console.log(JSON.stringify(intervals(rows, JSON.parse(read('segments-timeline.json'))), null, 2));
}

module.exports = { intervals };
