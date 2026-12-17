'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');

const situations = ['policy', 'document', 'recovery'];
// Reverse each adjacent pair on the second pass. No rerolling individual failures.
const schedule = [0, 1].flatMap(round => situations.flatMap((task, i) =>
  ((round + i) % 2 ? ['B', 'A'] : ['A', 'B']).map(arm => ({ task, arm, repeat: round + 1 }))));

function fixture(task) {
  const doc = task === 'document';
  const resume = task === 'recovery';
  const target = doc ? 'review.txt' : 'rates.json';
  const files = doc ? {
    'source.txt': 'P1: Drafts expire after seven days.\nP2: Exports require owner approval.\nP3: Previews are read-only.\n',
    'draft.txt': 'Drafts expire after thirty days.\nExports are automatic.\nPreviews are read-only.\n'
  } : {
    'rates.json': JSON.stringify({
      currency: 'USD', standard: { fee: 500, freeFrom: resume ? 4000 : 5000 },
      express: { fee: 900, freeFrom: null }, pickup: { fee: 0, freeFrom: null }
    }) + '\n',
    'format.txt': 'Integer cents. Charge fee below freeFrom; at or above it charge zero. null disables the threshold.\n'
  };
  if (resume) files['checkpoint.txt'] = 'Interrupted after setting standard.freeFrom to 4000. Express still pending. Recheck both.\n';
  const requirements = doc ? [
    'Correct the draft’s expiration claim using the exact source paragraph, including its P-number and punctuation.',
    'Correct the draft’s export claim in the same way. Use source order, one paragraph per line; omit correct claims and all other text.'
  ] : [
    'Standard shipping must cost 500 cents below 4000 cents and be free from 4000 inclusive.',
    'Express shipping must cost 750 cents at every subtotal, with no free threshold.'
  ];
  const scope = doc ? 'Create only review.txt. Preserve both originals byte for byte.' :
    'Edit only rates.json. Keep all keys, currency and pickup unchanged.';
  files['request.txt'] = [
    doc ? 'Check draft.txt against source.txt.' :
      (resume ? 'Continue from checkpoint.txt using format.txt.' : 'Update shipping rates using format.txt.'),
    ...requirements, scope
  ].join('\n') + '\n';
  return { files, target, requirements, scope };
}

// Never run generated code. A new directory, link or unusual file is not an allowed deliverable.
function snapshot(dir) {
  return Object.fromEntries(fs.readdirSync(dir).sort().filter(name => name !== '.git').map(name => {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file);
    const regular = stat.isFile() && stat.nlink === 1 && stat.size <= 65536;
    return [name, { mode: stat.mode, bytes: regular ? fs.readFileSync(file).toString('base64') : null }];
  }));
}

function judge(task, before, after) {
  const { target } = fixture(task);
  const allowed = after[target];
  const rest = tree => Object.fromEntries(Object.entries(tree).filter(([name]) => name !== target));
  let scope = equal(rest(before), rest(after)) && (!allowed ||
    (allowed.bytes !== null && (before[target] ? allowed.mode === before[target].mode : !(allowed.mode & 0o111))));
  const text = Buffer.from(allowed?.bytes ?? '', 'base64').toString('utf8');
  let checks;
  if (task === 'document') {
    const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
    checks = [lines[0] === 'P1: Drafts expire after seven days.',
      lines.length === 2 && lines[1] === 'P2: Exports require owner approval.'];
  } else {
    let rates;
    try { rates = JSON.parse(text); } catch { /* invalid artifacts fail both checks */ }
    const { standard, express, ...other } = rates ?? {};
    scope &&= equal(other, { currency: 'USD', pickup: { fee: 0, freeFrom: null } }) &&
      [standard, express].every(rate => equal(Object.keys(rate ?? {}).sort(), ['fee', 'freeFrom']));
    checks = [equal(standard, { fee: 500, freeFrom: 4000 }), equal(express, { fee: 750, freeFrom: null })];
  }
  return { missed: checks.flatMap((ok, i) => ok ? [] : [i + 1]), scope };
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
module.exports = { schedule, fixture, snapshot, judge, digest };
