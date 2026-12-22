'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const files = ['index.cjs', 'index.mjs'];
const requirements = [
  'Add diffWithInverse(before, after) as a named export in both CommonJS and ESM. Accept JSON values including primitives, arrays and objects. Return { forward, inverse } containing RFC 6902 JSON Patch operations. An equal pair returns two empty arrays. Use replace with path "" for a root change between different types or unequal primitives.',
  'Recurse through matching containers. For objects, remove old-only keys in their Object.keys order, visit common keys in their new Object.keys order, then add new-only keys in their Object.keys order. For arrays compare positions, remove surplus old indexes from highest to lowest first, visit shared indexes from lowest to highest, then append surplus new indexes in ascending order. Use numeric index tokens even for appends.',
  'Escape ~ as ~0 and / as ~1 in pointer segments. In both patch lists put a test of the current value immediately before each remove or replace. Build the inverse by undoing forward mutations in reverse order. An undone remove adds its original value, an undone replace restores its original value, and an undone add tests and removes its added value.',
  'Leave both inputs untouched. Copy object and array values in operations so the patches are independent of the input objects and of each other. Preserve existing diff and jsonPatchPathConverter behavior in both module formats.',
];

const test = (path, value) => ({ op: 'test', path, value });
const add = (path, value) => ({ op: 'add', path, value });
const replace = (path, value) => ({ op: 'replace', path, value });
const remove = path => ({ op: 'remove', path });

// Evaluate the emitted patches using JSON Pointer and array insertion semantics.
function apply(value, operations) {
  let doc = structuredClone(value);
  for (const { op, path, value } of operations) {
    const segments = path === '' ? [] : path.slice(1).split('/')
      .map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'));
    const key = segments.pop();
    const parent = segments.reduce((node, name) => node[name], doc);
    const prior = key === undefined ? doc : parent[key];
    if (op === 'test') {
      assert.deepEqual(prior, value);
    } else if (key === undefined) {
      assert.equal(op, 'replace');
      doc = structuredClone(value);
    } else if (Array.isArray(parent)) {
      if (op === 'replace') parent[key] = structuredClone(value);
      else if (op === 'remove') parent.splice(Number(key), 1);
      else if (op === 'add') parent.splice(Number(key), 0, structuredClone(value));
      else assert.fail('unknown operation');
    } else if (op === 'remove') {
      delete parent[key];
    } else if (op === 'replace' || op === 'add') {
      Object.defineProperty(parent, key, {
        value: structuredClone(value), enumerable: true, configurable: true, writable: true
      });
    } else {
      assert.fail('unknown operation');
    }
  }
  return doc;
}

async function checks({ pkg }) {
  const cjs = require(pkg);
  const esm = async () => import(pathToFileURL(path.join(pkg, 'index.mjs')).href);
  const calculate = (...args) => cjs.diffWithInverse(...args);
  function roundTrip(before, after, expected) {
    const result = calculate(before, after);
    if (expected) assert.deepEqual(result, expected);
    assert.deepEqual(apply(before, result.forward), after);
    assert.deepEqual(apply(after, result.inverse), before);
    return result;
  }
  return {
    'equal-values': () => {
      roundTrip({ nested: [null, { a: 1 }] }, { nested: [null, { a: 1 }] }, { forward: [], inverse: [] });
      roundTrip(false, false, { forward: [], inverse: [] });
      roundTrip({ a: 1, b: 2 }, { b: 2, a: 1 }, { forward: [], inverse: [] });
    },
    'root-replace': () => {
      roundTrip(null, [false], {
        forward: [test('', null), replace('', [false])],
        inverse: [test('', [false]), replace('', null)]
      });
      roundTrip('old', 7, {
        forward: [test('', 'old'), replace('', 7)],
        inverse: [test('', 7), replace('', 'old')]
      });
    },
    'object-order': () => {
      roundTrip({ removeB: 4, keepB: 5, keepA: 6, removeA: 7 },
        { addB: 8, keepA: 9, addA: 10, keepB: 11 }, {
          forward: [test('/removeB', 4), remove('/removeB'), test('/removeA', 7), remove('/removeA'),
            test('/keepA', 6), replace('/keepA', 9), test('/keepB', 5), replace('/keepB', 11),
            add('/addB', 8), add('/addA', 10)],
          inverse: [test('/addA', 10), remove('/addA'), test('/addB', 8), remove('/addB'),
            test('/keepB', 11), replace('/keepB', 5), test('/keepA', 9), replace('/keepA', 6),
            add('/removeA', 7), add('/removeB', 4)]
        });
    },
    'array-shrink': () => {
      roundTrip({ x: [{ name: 'a' }, 9, 8, 7] }, { x: [{ name: 'b' }, 9] }, {
        forward: [test('/x/3', 7), remove('/x/3'), test('/x/2', 8), remove('/x/2'),
          test('/x/0/name', 'a'), replace('/x/0/name', 'b')],
        inverse: [test('/x/0/name', 'b'), replace('/x/0/name', 'a'), add('/x/2', 8), add('/x/3', 7)]
      });
    },
    'array-grow': () => {
      roundTrip([1, ['a']], [0, ['a', 'b'], { z: 2 }, 3], {
        forward: [test('/0', 1), replace('/0', 0), add('/1/1', 'b'), add('/2', { z: 2 }), add('/3', 3)],
        inverse: [test('/3', 3), remove('/3'), test('/2', { z: 2 }), remove('/2'),
          test('/1/1', 'b'), remove('/1/1'), test('/0', 0), replace('/0', 1)]
      });
    },
    'escape-pointers': () => {
      roundTrip({ toString: 1, a: {} }, { constructor: 2, a: { valueOf: false } });
      roundTrip({ '~1/': { '': [1] } }, { '~1/': { '': [2], '~/x': 3 } }, {
        forward: [test('/~01~1//0', 1), replace('/~01~1//0', 2), add('/~01~1/~0~1x', 3)],
        inverse: [test('/~01~1/~0~1x', 3), remove('/~01~1/~0~1x'),
          test('/~01~1//0', 2), replace('/~01~1//0', 1)]
      });
    },
    'copy-values': () => {
      const before = { removed: [1], swapped: { old: { n: 2 } } };
      const after = { added: { n: [3] }, swapped: [{ n: 4 }] };
      const initialBefore = structuredClone(before);
      const initialAfter = structuredClone(after);
      const { forward, inverse } = roundTrip(before, after);
      assert.deepEqual(before, initialBefore);
      assert.deepEqual(after, initialAfter);
      const initialForward = structuredClone(forward);
      const initialInverse = structuredClone(inverse);
      before.removed.push(10);
      after.added.n.push(20);
      assert.deepEqual(forward, initialForward);
      assert.deepEqual(inverse, initialInverse);
      const added = forward.find(op => op.op === 'add' && op.path === '/added');
      added.value.n.push(30);
      assert.deepEqual(inverse, initialInverse);
    },
    'esm-export': async () => {
      const { diffWithInverse } = await esm();
      const before = { 'a/b': [1, 2, 3], nested: { a: 'a' } };
      const after = { 'a/b': [2], nested: { b: 'b' } };
      assert.deepEqual(diffWithInverse(before, after), calculate(before, after));
      assert.deepEqual(diffWithInverse(['a'], ['b']), {
        forward: [test('/0', 'a'), replace('/0', 'b')],
        inverse: [test('/0', 'b'), replace('/0', 'a')]
      });
    },
    'legacy-cjs': () => {
      assert.deepEqual(cjs.diff({ a: [1, 2, 3], c: 0 }, { a: [1, 5], d: 2 }),
        [{ op: 'remove', path: ['a', 2] }, { op: 'remove', path: ['c'] },
          { op: 'replace', path: ['a', 1], value: 5 }, { op: 'add', path: ['d'], value: 2 }]);
      assert.deepEqual(cjs.diff({ a: 1 }, { a: 2 }, path => path.join('.')),
        [{ op: 'replace', path: 'a', value: 2 }]);
    },
    'legacy-esm': async () => {
      const { diff, jsonPatchPathConverter } = await esm();
      assert.deepEqual(diff({ a: { b: 1 }, d: 3 }, { a: { b: 2, c: 4 } }, jsonPatchPathConverter),
        [remove('/d'), replace('/a/b', 2), add('/a/c', 4)]);
      assert.equal(jsonPatchPathConverter(['~/', 0]), '/~//0');
    }
  };
}

module.exports = { requirements, files, checks };
