'use strict';

// Only preloaded by the status test. Stop the writer at the two publication
// boundaries used by replacePrivate (rename) and savePrivate (link/unlink).
const fs = require('node:fs');
const mode = process.env.PUBLICATION;
const intake = process.argv.at(-1);
const record = intake.replace(/\.intake\.json$/, mode === 'link' ? '.supervisor-status.json' : '.journal.json');
const data = fs.readFileSync(record);
const temporary = record + '.publish';
const open = fs.openSync;
const stat = fs.fstatSync;
let publications = 0;
let publishing;
fs.openSync = (file, ...args) => {
  if (file !== record || (publications && mode !== 'continuous')) return open(file, ...args);
  publications++;
  if (mode === 'link') fs.linkSync(record, temporary);
  else fs.writeFileSync(temporary, mode === 'invalid' ? '{}' : data, { mode: 0o600 });
  if (mode === 'link' || mode === 'during-read') {
    publishing = open(file, ...args);
    return publishing;
  }
  const prior = mode === 'after-open' ? open(file, ...args) : undefined;
  fs.renameSync(temporary, record);
  return prior ?? open(file, ...args);
};
fs.fstatSync = (fd, ...args) => {
  const snapshot = stat(fd, ...args);
  if (fd === publishing) {
    if (mode === 'link') fs.unlinkSync(temporary);
    else fs.renameSync(temporary, record);
    publishing = undefined;
  }
  return snapshot;
};
process.on('exit', () => {
  if (!publications || publications > 3) process.exitCode = 92;
});
