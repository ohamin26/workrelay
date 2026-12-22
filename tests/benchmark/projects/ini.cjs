'use strict';

const assert = require('node:assert/strict');

const requirements = [
  'Add an optional duplicateKeys setting to both decode and parse. Accept "last" (the default, preserving existing behavior), "first" (ignore later scalar assignments in the same section), and "error" (throw on the first duplicate). Treat undefined as omitted and throw TypeError for every other value, even with empty input.',
  'For "first" and "error", track scalar assignments by decoded key (including bare keys and quoted keys) within the root or each decoded section heading before dotted-section expansion. Repeated headings share history even after visiting another section. Escaped dotted names and nested headings stay distinct.',
  'In "error" mode, throw SyntaxError with properties key (decoded string), section (decoded heading string before dotted-section expansion, or null at the root), lineNumber (duplicate), and firstLineNumber (first assignment). Use 1-based physical line numbers including comments and blanks. Count CRLF as one break and accept LF, CRLF, and CR.',
  'Explicit [] array entries retain existing behavior and do not count as scalar assignments. With bracketedArray: false, preserve existing array accumulation for every duplicateKeys mode (still validate the option). Preserve default decode, encode, stringify, safe, unsafe, and the parse/decode alias.',
];

const files = ['lib/ini.js'];

function checks({ pkg }) {
  const ini = require(pkg);
  const duplicates = 'theme=light\ntheme=dark';
  const splitSections = '[a\\.b]\nmode=flat\n[a.b]\nmode=nested\n[a\\.b]\nmode=ignored';

  function duplicate(operation, properties) {
    assert.throws(operation, error => {
      assert.ok(error instanceof SyntaxError);
      for (const [property, value] of Object.entries(properties)) {
        assert.equal(error[property], value, property);
      }
      return true;
    });
  }

  return {
    'first-root': () => {
      const result = ini.decode('ready\n"ready"=false\n' + duplicates, { duplicateKeys: 'first' });
      assert.equal(result.ready, true);
      assert.equal(result.theme, 'light');
      const named = ini.parse('constructor=a\nconstructor=b\ntoString=x', { duplicateKeys: 'first' });
      assert.equal(named.constructor, 'a');
      assert.equal(named.toString, 'x');
    },
    'first-across-headings': () => {
      const input = 'mode=root\n[alpha]\nmode=one\n[beta]\nmode=two\n[alpha]\nmode=three';
      const result = ini.parse(input, { duplicateKeys: 'first' });
      assert.equal(result.mode, 'root');
      assert.equal(result.alpha.mode, 'one');
      assert.equal(result.beta.mode, 'two');
    },
    'first-escaped-section': () => {
      const result = ini.decode(splitSections.replace('[a.b]', '[a.c]'), { duplicateKeys: 'first' });
      assert.equal(result['a.b'].mode, 'flat');
      assert.equal(result.a.c.mode, 'nested');
    },
    'error-root-line-numbers': () => {
      const input = '# preset\r\n\r\nsetting=true\r\n; comment\r\n"setting"=false\r\nsetting=null';
      duplicate(() => ini.parse(input, { duplicateKeys: 'error' }), {
        key: 'setting', section: null, lineNumber: 5, firstLineNumber: 3,
      });
      duplicate(() => ini.parse('flag\r\n# comment\r\n\n\rflag=false', { duplicateKeys: 'error' }), {
        key: 'flag', section: null, lineNumber: 5, firstLineNumber: 1,
      });
    },
    'error-section-line-numbers': () => {
      const input = splitSections.replaceAll('\n', '\r');
      duplicate(() => ini.decode(input, { duplicateKeys: 'error' }), {
        key: 'mode', section: 'a\\.b', lineNumber: 6, firstLineNumber: 2,
      });
    },
    'error-with-array-mix': () => {
      const input = '[paths]\npath[]=one\npath=two\npath[]=three';
      assert.deepEqual(ini.parse(input, { duplicateKeys: 'error' }).paths.path, ['one', 'two', 'three']);
      duplicate(() => ini.parse(input + '\npath=four', { duplicateKeys: 'error' }), {
        key: 'path', section: 'paths', lineNumber: 5, firstLineNumber: 3,
      });
    },
    'validate-option-values': () => {
      for (const value of ['FIRST', '', true, 1, null]) {
        assert.throws(() => ini.decode('', { duplicateKeys: value, bracketedArray: false }), TypeError);
      }
    },
    'mode-and-array-compatibility': () => {
      assert.equal(ini.decode(duplicates, { duplicateKeys: 'last' }).theme, 'dark');
      assert.equal(ini.decode(duplicates, { duplicateKeys: undefined }).theme, 'dark');
      for (const duplicateKeys of ['last', 'first', 'error']) {
        assert.deepEqual(ini.parse(duplicates, { duplicateKeys, bracketedArray: false }).theme, ['light', 'dark']);
      }
      const mixed = 'list[]=a\nlist=b\nlist=c\nlist[]=d';
      assert.deepEqual(ini.parse(mixed, { duplicateKeys: 'first' }).list, ['a', 'b', 'd']);
    },
    'legacy-parse': () => {
      assert.equal(ini.parse, ini.decode);
      const result = ini.parse(duplicates + '\n[meta]\nready\nitems[]=a\nitems[]=b\nitem=a\\#b # comment');
      assert.equal(result.theme, 'dark');
      assert.equal(result.meta.ready, true);
      assert.deepEqual(result.meta.items, ['a', 'b']);
      assert.equal(result.meta.item, 'a#b');
    },
    'legacy-stringify': () => {
      assert.equal(ini.stringify, ini.encode);
      const encoded = ini.encode({ z: null, a: { name: ['a#1', 'b'], enabled: false } }, { sort: true, platform: 'linux' });
      assert.equal(encoded, 'z=null\n\n[a]\nenabled=false\nname[]=a\\#1\nname[]=b\n');
      assert.equal(ini.unsafe(ini.safe('a#b;c')), 'a#b;c');
    },
  };
}

module.exports = { requirements, files, checks };
