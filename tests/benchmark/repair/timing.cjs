'use strict';

const fs = require('node:fs');
const path = require('node:path');

const now = process.hrtime.bigint;
const enabled = dir => fs.existsSync(path.join(dir, 'time-repairs'));
const state = dir => path.join(dir, '.repair-start');

function fields(start, end) {
  if (typeof start !== 'bigint' || start > end) return {};
  const repairMs = Number((end - start) / 1_000_000n);
  return Number.isSafeInteger(repairMs) ? { repairMs } : {};
}

// The manual desk is a new process for each command. Keep only the pending
// start in a disposable fixture file, never in the exported event stream.
function takeDeskStart(dir, run) {
  const file = state(dir);
  let descriptor;
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    descriptor = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128) return undefined;
    const bytes = Buffer.alloc(129);
    const count = fs.readSync(descriptor, bytes);
    const match = /^([^\n]+)\n(\d{1,24})\n$/.exec(bytes.toString('utf8', 0, count));
    return count === stat.size && match && run === match[1] ? BigInt(match[2]) : undefined;
  } catch (error) {
    if (!error.code) throw error;
    return undefined;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    // An invalid or stale clock sample must not affect the verification verdict.
    try { fs.unlinkSync(file); } catch (error) { if (!error.code) throw error; }
  }
}

function markDeskStart(dir, run) {
  try {
    fs.writeFileSync(state(dir), run + '\n' + now() + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!error.code) throw error;
  }
}

module.exports = { now, enabled, fields, takeDeskStart, markDeskStart };
