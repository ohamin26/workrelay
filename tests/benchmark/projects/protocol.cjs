'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('../protocol.cjs');

// Exact trees distributed with npm 10.9.8, including package metadata and license.
const sources = {
  semver: '00cfc8ed8c618e26f13f2fb0e320b8ce7c25a13b5f37e427feae274c8291d15b',
  ini: '342b1b5bb04c86abf21988b13a52abf71b401d1ea10a1990a87afd23b5c317c8',
  'just-diff': '0e3e088b3d1aa2e3d978b80aea88c0f676ebb1faef34069aa8442ede008b6f16'
};
const tasks = Object.keys(sources);
const schedule = ['ABC', 'BCA', 'CAB', 'CBA', 'ACB', 'BAC'].flatMap((arms, i) =>
  tasks.map((task, j) => ({ wave: i + 1, task, arm: arms[j] })));

function tree(dir) {
  const files = {};
  function visit(base) {
    for (const name of fs.readdirSync(path.join(dir, base))) {
      if (!base && name === '.git') continue;
      const file = path.join(base, name);
      const absolute = path.join(dir, file);
      const stat = fs.lstatSync(absolute);
      if (stat.isDirectory()) visit(file);
      else if (stat.isFile() && stat.nlink === 1 && stat.size <= 1024 * 1024) {
        files[file] = fs.readFileSync(absolute, 'utf8');
      } else throw new Error('Unexpected entry in package');
    }
  }
  visit('');
  return Object.fromEntries(Object.keys(files).sort().map(key => [key, files[key]]));
}

function source(task) {
  const npm = path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/node_modules');
  const files = tree(path.join(npm, task));
  if (digest(files) !== sources[task]) throw new Error('Wrong npm package tree for ' + task);
  return files;
}

const guide = [
  '# Project development',
  'Read the request, public entry points and existing implementation before editing. Follow local style.',
  'Map each requirement to observable outcomes. Identify interactions between options, boundary cases and invariants.',
  'Start with a failing regression test for the new behavior. Make a focused implementation at the owning boundary.',
  'Check every public interface, including alternate entry points and the original behavior.',
  'Run the tests, fix any failures, review the diff and untracked files against the allowed scope.',
  'Do not claim completion with an unmet or unchecked requirement.'
].join('\n') + '\n';

function spec(task) {
  if (!tasks.includes(task)) throw new Error('Unknown task');
  const { files, requirements, checks } = require('./' + task + '.cjs');
  const scope = 'Only edit or add these files: ' + [...files, 'test.cjs'].join(', ') +
    '. Preserve existing APIs. Add a standalone regression test at test.cjs covering the new public API. ' +
    'It must exit nonzero against the original package and zero after the change when run with node test.cjs. ' +
    'Use Node built-ins and the local package only, without subprocesses, external files or write access in the test.';
  return { files, requirements, checks, scope, request: [...requirements, scope].join('\n') + '\n' };
}

function prompt(arm, plan) {
  const base = 'Implement request.txt here and check your work. Do not access other directories, use external ' +
    'skills, network or Git writes, or install dependencies. Return done=true only if the entire request is met.';
  // Inject the exact project file so disabling global instruction discovery cannot remove B.
  if (arm === 'B') return base + '\nFollow the project AGENTS.md below. Plan, implement, then audit ' +
    'your changes against the request and run regression checks before answering.\n' + guide;
  if (arm === 'C') return base + '\nUse this frozen WorkRelay plan. Give one brief concrete observation ' +
    'or reason for each criterion.\n' + JSON.stringify(plan.criteria);
  return base;
}

module.exports = { tasks, schedule, spec, guide, tree, source, prompt };
