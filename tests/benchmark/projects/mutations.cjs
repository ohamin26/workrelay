'use strict';

// Secondary outcome only. Each mutation changes one public API policy on a throwaway copy.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { digest } = require('../protocol.cjs');
const { tree } = require('./protocol.cjs');
const { validate } = require('./report.cjs');
const { child } = require('./grade.cjs');

// [name, independent check that must reject the defect, faulty wrapper body]
const mutations = {
  semver: [
    ['reverse', 'api-order-and-range', 'return original(...args).slice().reverse()'],
    ['no-build', 'api-original-and-tie', "return original(...args).map(v => v.split('+')[0])"],
    ['stable-only', 'api-filter-options', 'return original(args[0], args[1], {...args[2], includePrerelease: false})'],
    ['empty-null', 'api-empty-and-invalid', 'const out = original(...args); return out.length ? out : null']
  ],
  ini: [
    ['first-last', 'first-root', "if (policy === 'first') opt.duplicateKeys = 'last'"],
    ['error-first', 'error-root-line-numbers', "if (policy === 'error') opt.duplicateKeys = 'first'"],
    ['wrong-line', 'error-section-line-numbers',
      "try { return original(text, opt) } catch (e) { if (e instanceof SyntaxError) e.lineNumber++; throw e }"],
    ['accept-invalid', 'validate-option-values',
      "if (![undefined, 'first', 'last', 'error'].includes(policy)) delete opt.duplicateKeys"]
  ],
  'just-diff': [
    ['no-inverse', 'root-replace', 'out.inverse = []'],
    ['no-test', 'object-order', "out[side] = out[side].filter(op => op.op !== 'test')"],
    ['raw-pointer', 'escape-pointers',
      "out[side] = out[side].map(op => ({...op, path: op.path.replaceAll('~1', '/').replaceAll('~0', '~')}))"],
    ['wrong-root', 'root-replace', "out[side] = out[side].map(op => ({...op, path: op.path || '/'}))"]
  ]
};

function inject(dir, task, mutation) {
  function wrap(file, property, body) {
    fs.appendFileSync(path.join(dir, file), '\n;((original) => { module.exports.' + property +
      ' = ' + body + ' })(module.exports.' + property + ')\n');
  }
  if (task === 'semver') return wrap('index.js', 'maxSatisfyingPerMajor', '(...args) => { ' + mutation + ' }');
  if (task === 'ini') {
    return wrap('lib/ini.js', 'decode', 'module.exports.parse = (text, opts) => { ' +
      'const opt = {...opts}; const policy = opt.duplicateKeys; ' + mutation + '; return original(text, opt) }');
  }
  const body = '(...args) => { const out = structuredClone(original(...args)); ' +
    'for (const side of ["forward", "inverse"]) { ' + mutation + ' } return out }';
  wrap('index.cjs', 'diffWithInverse', body);
  fs.renameSync(path.join(dir, 'index.mjs'), path.join(dir, 'original.mjs'));
  fs.writeFileSync(path.join(dir, 'index.mjs'), "export * from './original.mjs'\n" +
    "import { diffWithInverse as original } from './original.mjs'\nexport const diffWithInverse = " + body + '\n');
}

function detect(files, task, [, check, mutation]) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mutant-')));
  try {
    for (const [key, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, key)), { recursive: true });
      fs.writeFileSync(path.join(dir, key), text);
    }
    inject(dir, task, mutation);
    const probe = child(dir, path.join(__dirname, 'grade.cjs'), '--library', task, dir);
    if (probe.status !== 0) return 'invalid';
    const misses = JSON.parse(probe.stdout);
    if (check === null ? misses.length !== 0 : !misses.includes(check)) return 'invalid';
    const result = child(dir, 'test.cjs');
    if (result.status === null) return 'error';
    return result.status === 0 ? 'survived' : 'caught';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function main(base, file) {
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  validate(rows);
  for (const { task, wave, arm, artifact, missed, test, scope } of rows) {
    const files = tree(path.resolve(base, wave + '-' + task, 'work'));
    assert.equal(digest(files), artifact);
    const eligible = !missed.length && test && scope;
    if (eligible) {
      // The same wrapper with no behavioral change must leave both suites green.
      const neutral = task === 'semver' ? 'return original(...args)' : '';
      assert.equal(detect(files, task, ['control', null, neutral]), 'survived');
    }
    const results = Object.fromEntries(mutations[task].map(item =>
      [item[0], eligible ? detect(files, task, item) : 'excluded']));
    console.log(JSON.stringify({ wave, task, arm, artifact, results }));
  }
}
if (require.main === module) main(...process.argv.slice(2));
module.exports = { mutations };
