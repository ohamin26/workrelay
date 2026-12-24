'use strict';

const { gzipSync } = require('node:zlib');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');

// Keep the reproducible synthetic trial data in the read-only CI log, split
// into short lines. Never include .git, task directories, or live model logs.
for (const [name, file] of [['install', 'install.json'], ['trials', 'trials.json']]) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (!report || !Object.keys(report).length) throw Error('Missing comparison evidence');
  const data = gzipSync(JSON.stringify(report));
  const chunks = data.toString('base64').match(/.{1,3000}/g);
  const digest = createHash('sha256').update(data).digest('hex');
  console.log('WORKRELAY-REPORT', name, chunks.length, digest);
  chunks.forEach((chunk, i) => console.log('WORKRELAY-CHUNK', name, i, chunk));
}
