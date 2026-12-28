'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');

const root = path.resolve(__dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const hosts = ['codex', 'claude-code'];
const configDir = { codex: '.codex', 'claude-code': '.claude' };
const packageSource = path.join(root, 'packages', 'workrelay');
const sourceManifest = JSON.parse(fs.readFileSync(path.join(packageSource, 'package.json'), 'utf8'));
const packagedVersion = sourceManifest.version;
const canonicalSkill = path.join(root, 'skills', 'workrelay');
const builtRuntime = path.join(root, '.candidate', 'qualification');
const runtimeFiles = ['NOTICE.txt', 'flock.node', 'workrelay.cjs'];
const skillFiles = () => [
  ...files(canonicalSkill),
  ...runtimeFiles.map(name => `runtime/${name}`),
].sort();
const packInputs = [
  'scripts', 'packages/workrelay', 'skills/workrelay', 'tsconfig.json', 'package-lock.json',
  '.candidate/qualification',
];
let temporary;
let bin;
let packageRoot;

function isolatedEnvironment(home, extras = {}) {
  return {
    PATH: [path.dirname(process.execPath), process.env.PATH].filter(Boolean).join(path.delimiter),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, 'xdg-config'),
    XDG_CACHE_HOME: path.join(home, 'xdg-cache'),
    npm_config_userconfig: path.join(home, 'no-user-npmrc'),
    npm_config_globalconfig: path.join(home, 'no-global-npmrc'),
    npm_config_cache: path.join(home, 'npm-cache'),
    npm_config_offline: 'true',
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    ...extras,
  };
}

function run(command, args, { cwd, env, input } = {}) {
  const result = spawnSync(command, args, { cwd, env, input, encoding: 'utf8', timeout: 30_000 });
  if (result.error) throw result.error;
  assert.equal(result.signal, null, `${command} ${args.join(' ')} was killed`);
  return result;
}

function success(result) {
  assert.equal(result.status, 0, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
  return result.stdout;
}

function rejected(result) {
  assert.notEqual(result.status, 0, `unexpected success: ${result.stdout}`);
}

function directory(parent, prefix) {
  return fs.mkdtempSync(path.join(parent, prefix));
}

function fixture(parent = temporary) {
  const cwd = directory(parent, 'workrelay-scenario-');
  const home = path.join(cwd, 'home');
  fs.mkdirSync(home);
  const env = isolatedEnvironment(home);
  return {
    cwd,
    home,
    env,
    destination: (host) => path.join(home, configDir[host], 'skills', 'workrelay'),
    init: (args, input) => run(bin, ['init', ...args], { cwd, env, input }),
  };
}

// Enumerate regular files without following symlinks. Include empty directories
// when comparing a user's existing installation, but not in npm's file list.
function inventory(base) {
  const entries = new Map();
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullname = path.join(dir, item.name);
      entries.set(path.relative(base, fullname).split(path.sep).join('/'), item);
      if (item.isDirectory()) visit(fullname);
    }
  }
  visit(base);
  return entries;
}

function files(base) {
  return [...inventory(base)]
    .filter(([, item]) => !item.isDirectory())
    .map(([name, item]) => {
      assert.ok(item.isFile(), `not a regular file: ${name}`);
      return name;
    })
    .sort();
}

function checkCanonicalSkill(installed) {
  const expected = skillFiles();
  assert.deepEqual(files(installed), expected);
  for (const name of expected) {
    const source = name.startsWith('runtime/') ? path.join(builtRuntime, path.basename(name)) :
      path.join(canonicalSkill, name);
    assert.deepEqual(
      fs.readFileSync(path.join(installed, name)),
      fs.readFileSync(source),
      name,
    );
  }
}

function snapshot(base) {
  return [...inventory(base)].sort(([a], [b]) => a.localeCompare(b)).map(([name, item]) => {
    const fullname = path.join(base, name);
    const { mode, ino, mtimeMs } = fs.lstatSync(fullname);
    const content = item.isSymbolicLink() ? fs.readlinkSync(fullname) :
      item.isDirectory() ? null : createHash('sha256').update(fs.readFileSync(fullname)).digest('hex');
    return { name, mode, ino, mtimeMs, content };
  });
}

before(() => {
  temporary = directory(os.tmpdir(), 'workrelay-package-test-');
  const home = directory(temporary, 'npm-home-');
  const output = directory(temporary, 'packed-');
  const prefix = directory(temporary, 'prefix-');
  const env = isolatedEnvironment(home);

  success(run(process.execPath, [path.join(root, 'scripts', 'pack-workrelay.cjs'), '--out-dir', output],
    { cwd: temporary, env }));
  const tarball = path.join(output, `workrelay-${packagedVersion}.tgz`);
  assert.deepEqual(fs.readdirSync(output), [path.basename(tarball)]);
  success(run(npm, ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--prefix', prefix, tarball], { cwd: temporary, env }));
  packageRoot = path.join(prefix, 'node_modules', 'workrelay');
  bin = path.join(prefix, 'node_modules', '.bin', 'workrelay');
  assert.ok(fs.existsSync(bin), 'npm did not link the workrelay executable');
  for (const dir of Object.values(configDir)) {
    assert.ok(!fs.existsSync(path.join(home, dir)), 'npm install activated a host');
  }
});

after(() => {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
});

test('tarball installs only the public npm package and canonical skill files', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).license, 'MIT');
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json')));
  assert.equal(manifest.name, 'workrelay');
  assert.equal(sourceManifest.private, true);
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.version, packagedVersion);
  assert.equal(manifest.license, 'MIT');
  assert.deepEqual(manifest.os, [process.platform]);
  assert.deepEqual(manifest.cpu, [process.arch]);
  assert.deepEqual(manifest.repository, {
    type: 'git',
    url: 'git+https://github.com/ohamin26/workrelay.git',
  });
  assert.equal(manifest.homepage, 'https://github.com/ohamin26/workrelay#readme');
  assert.deepEqual(manifest.bugs, { url: 'https://github.com/ohamin26/workrelay/issues' });
  assert.deepEqual(Object.keys(manifest.bin), ['workrelay']);
  assert.equal(path.normalize(manifest.bin.workrelay), path.join('bin', 'workrelay.cjs'));
  assert.deepEqual(manifest.dependencies ?? {}, {});
  assert.deepEqual(manifest.optionalDependencies ?? {}, {});
  assert.deepEqual(manifest.scripts ?? {}, {});
  const packedFiles = files(packageRoot);
  assert.deepEqual(packedFiles, [
    'LICENSE',
    'README.md',
    'bin/workrelay.cjs',
    'docs/README.ko.md',
    'package.json',
    ...skillFiles().map((name) => `skills/workrelay/${name}`),
  ].sort());
  // The public package carries the host installer and skill, never the
  // repository's legacy orchestration CLI, private config, or tmux payload.
  assert.ok(!packedFiles.some((name) =>
    /(^|\/)(?:orchestration|\.workrelay|tmux)(?:\/|$)/i.test(name) ||
    /(?:^|\/)(?:orchestrator|workrelay-orchestrator)(?:\.[^/]*)?$/i.test(name)),
  `legacy executable/config/tmux content leaked into tarball: ${packedFiles.join(', ')}`);
  assert.deepEqual(fs.readFileSync(path.join(packageRoot, 'LICENSE')),
    fs.readFileSync(path.join(root, 'LICENSE')));
  assert.equal(packedFiles.some(name => name.endsWith('.rb')), false);
  for (const file of runtimeFiles) {
    assert.equal(fs.statSync(path.join(packageRoot, 'skills/workrelay/runtime', file)).mode & 0o111, 0);
  }
  assert.equal(readPackageFile('skills/workrelay/runtime/NOTICE.txt'), 'No bundled third-party modules.\n');
  const bundled = readPackageFile('skills/workrelay/runtime/workrelay.cjs');
  assert.ok(!bundled.includes(root));
  assert.doesNotMatch(bundled, /@langchain\/langgraph|(?:status|destination)\.rb/);
  checkCanonicalSkill(path.join(packageRoot, 'skills', 'workrelay'));
});

function readPackageFile(relative) {
  return fs.readFileSync(path.join(packageRoot, relative), 'utf8');
}

test('packed npm README editions match their canonical source files', () => {
  for (const [packed, source] of [['README.md', 'README.md'], ['docs/README.ko.md', 'README.ko.md']]) {
    assert.equal(readPackageFile(packed), fs.readFileSync(path.join(packageSource, source), 'utf8'), packed);
  }
});

test('packed npm READMEs expose localized installation and task examples', () => {
  const english = readPackageFile('README.md');
  const korean = readPackageFile('docs/README.ko.md');
  const localInstall = 'npm exec --offline --ignore-scripts --yes --package="$WORKRELAY_TARBALL" -- workrelay init';
  assert.match(english, /^# WorkRelay\n\n\*\*English\*\*/);
  assert.ok(english.includes(localInstall));
  assert.match(english, /\$workrelay Review this README/);
  assert.match(english, /\/workrelay Review this README/);
  assert.match(english, /blob\/main\/packages\/workrelay\/README\.ko\.md/);
  assert.match(korean, /^# WorkRelay\n\n\[English\]/);
  assert.ok(korean.includes(localInstall));
  assert.match(korean, /blob\/main\/packages\/workrelay\/README\.md/);
  assert.match(korean, /OWNER\/REPO/);
});

test('both packed npm README editions link to the same public PR example', () => {
  for (const name of ['README.md', 'docs/README.ko.md']) {
    assert.match(readPackageFile(name), /\]\(https:\/\/github\.com\/ohamin26\/workrelay\/pull\/38\)/, name);
  }
});

function assertNearTopLink(markdown, label, target, document) {
  const top = markdown.split('\n').slice(0, 12).join('\n');
  assert.ok(top.includes(`[${label}](${target})`) || top.includes(`[${label}](./${target})`),
    `${document} is missing its near-top ${label} link to ${target}`);
}

for (const base of ['SKILL', 'references/execution', 'references/merge', 'references/supervision', 'references/verification']) {
  test(`the packed ${base} documentation has both editions and reciprocal local links`, () => {
    const english = readPackageFile(`skills/workrelay/${base}.md`);
    const korean = readPackageFile(`skills/workrelay/${base}.ko.md`);
    const basename = path.basename(base);
    assertNearTopLink(english, '한국어', `${basename}.ko.md`, `${base}.md`);
    assertNearTopLink(korean, 'English', `${basename}.md`, `${base}.ko.md`);
    if (base === 'SKILL') {
      // Installed skills cannot resolve a relative link into the development repository.
      for (const [guide, name] of [[english, 'archive.md'], [korean, 'archive.ko.md']]) {
        assert.ok(guide.includes(`](https://github.com/ohamin26/workrelay/blob/v${packagedVersion}/docs/standalone-runner/${name})`));
      }
    }
  });
}

test('only the English packaged SKILL file has skill registration metadata', () => {
  const frontMatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(readPackageFile('skills/workrelay/SKILL.md'));
  assert.ok(frontMatter, 'SKILL.md is missing YAML front matter');
  assert.match(frontMatter[1], /^name: workrelay$/m);
  assert.doesNotMatch(readPackageFile('skills/workrelay/SKILL.ko.md'), /^---(?:\r?\n|$)/);
});

function copyBuild(checkout) {
  for (const rel of ['package.json', 'LICENSE', ...packInputs]) {
    const copy = path.join(checkout, rel);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.cpSync(path.join(root, rel), copy, { recursive: true });
  }
}

const skillVersion = 'skills/workrelay/VERSION';
const npmManifest = 'packages/workrelay/package.json';
const nativeSource = 'packages/workrelay/native/flock.c';
const cliSource = 'packages/workrelay/src/cli/workrelay.ts';

for (const [name, file, change] of [
  ['skill version', skillVersion, value => value.trim() + '-other\n'],
  ['npm version', npmManifest, value => JSON.stringify({ ...JSON.parse(value), version: '0.0.0-other' })],
  ['TypeScript source', cliSource, value => value + '\n// changed\n'],
  ['native source', nativeSource, value => value + '\n// changed\n'],
  ['missing build receipt', '.candidate/qualification/build.json', null],
]) {
  test('packaging rejects stale inputs after a change to ' + name, () => {
    const { cwd, env } = fixture();
    copyBuild(cwd);
    const input = path.join(cwd, file);
    if (change) fs.writeFileSync(input, change(fs.readFileSync(input, 'utf8')));
    else fs.rmSync(input, { force: true });
    const output = directory(cwd, 'packed-');
    const result = run(process.execPath, ['scripts/pack-workrelay.cjs', '--out-dir', output], { cwd, env });
    rejected(result);
    assert.match(result.stderr, /build receipt|build\.json/);
    assert.deepEqual(fs.readdirSync(output), []);
  });
}

test('packaging rejects mixed builds and reproduces the same archive after rebuilding', () => {
  const { cwd, env } = fixture();
  copyBuild(cwd);
  env.NODE_PATH = path.join(root, 'node_modules');
  if (process.env.WORKRELAY_NODE_INCLUDE) env.WORKRELAY_NODE_INCLUDE = process.env.WORKRELAY_NODE_INCLUDE;
  if (process.env.CC) env.CC = process.env.CC;
  const execute = (...args) => run(process.execPath, args, { cwd, env });
  const build = () => {
    success(execute('scripts/build-lock.cjs'));
    success(execute('scripts/build-candidates.cjs'));
  };
  const packed = () => {
    const out = directory(cwd, 'rebuild-');
    success(execute('scripts/pack-workrelay.cjs', '--out-dir', out));
    return fs.readFileSync(path.join(out, 'workrelay-' + packagedVersion + '.tgz'));
  };
  build();
  const first = packed();
  build();
  assert.deepEqual(packed(), first);
  const native = path.join(cwd, nativeSource);
  const cli = path.join(cwd, cliSource);
  const original = fs.readFileSync(native, 'utf8');
  fs.writeFileSync(native, original.replace('Expected an open file descriptor.', 'Different build.'));
  fs.appendFileSync(cli, '\nconsole.log("different build");\n');
  fs.appendFileSync(path.join(cwd, 'packages/workrelay/src/feasibility/direct.ts'), '\nconsole.log("different build");\n');
  const stale = execute('scripts/build-candidates.cjs');
  rejected(stale);
  assert.match(stale.stderr, /build receipt/);
  build();
  for (const [engine, file, script, args] of [
    ['qualification', 'workrelay.cjs', 'pack-workrelay', []],
    ['qualification', 'flock.node', 'pack-workrelay', []],
    ['qualification', 'workrelay.cjs', 'pack-candidates', ['--qualification']],
    ['direct', 'workrelay.cjs', 'pack-candidates', []],
    ['common', 'flock.node', 'pack-candidates', []],
    ['common', 'lock.cjs', 'pack-candidates', []],
  ]) {
    const rel = path.join('.candidate', engine, file);
    const target = path.join(cwd, rel);
    const saved = target + '.saved';
    const out = directory(cwd, 'mixed-');
    fs.renameSync(target, saved);
    fs.copyFileSync(path.join(root, rel), target);
    if (file === 'lock.cjs') fs.appendFileSync(target, '\n// changed\n');
    assert.ok(!fs.readFileSync(target).equals(fs.readFileSync(saved)), file + ' did not change');
    const result = execute('scripts/' + script + '.cjs', ...args, '--out-dir', out);
    rejected(result);
    assert.match(result.stderr, /build receipt/);
    assert.deepEqual(fs.readdirSync(out), []);
    fs.renameSync(saved, target);
  }
});

for (const script of ['pack-workrelay', 'pack-candidates']) {
  const pack = script === 'pack-workrelay' ? ['scripts/pack-workrelay.cjs'] :
    ['scripts/pack-candidates.cjs', '--qualification'];

  test(script + ' rejects a staged installer from a different build', () => {
    const { cwd, env } = fixture();
    copyBuild(cwd);
    // Simulate a checkout switch between copying the installer and packing.
    fs.writeFileSync(path.join(cwd, 'switch.cjs'), [
      "const fs = require('node:fs');",
      "const copy = fs.copyFileSync;",
      "fs.copyFileSync = (from, to, flags) => {",
      "  copy(from, to, flags);",
      "  if (to.endsWith('/bin/workrelay.cjs')) fs.appendFileSync(to, '// other installer');",
      "};",
    ].join('\n'));
    const out = directory(cwd, 'switched-');
    const result = run(process.execPath, ['--require', './switch.cjs', ...pack, '--out-dir', out], { cwd, env });
    rejected(result);
    assert.match(result.stderr, /build receipt/);
    assert.deepEqual(fs.readdirSync(out), []);
  });

  test(script + ' rejects an unloadable native module even with a matching receipt', () => {
    const { cwd, env } = fixture();
    copyBuild(cwd);
    const build = path.join(cwd, '.candidate/qualification');
    const receipt = path.join(build, 'build.json');
    const record = JSON.parse(fs.readFileSync(receipt));
    fs.writeFileSync(path.join(build, 'flock.node'), 'invalid');
    record.outputs['flock.node'] = createHash('sha256').update('invalid').digest('hex');
    fs.writeFileSync(receipt, JSON.stringify(record));
    const out = directory(cwd, 'invalid-');
    const result = run(process.execPath, [...pack, '--out-dir', out], { cwd, env });
    rejected(result);
    assert.match(result.stderr, /Invalid native lock module/);
    assert.deepEqual(fs.readdirSync(out), []);
  });
}

test('packaging refuses missing or mismatched publish inputs without creating an artifact', () => {
  for (const defect of [
    'missing-root', 'missing-skill', 'mismatched', 'missing-package-readme-ko', 'missing-skill-doc-ko',
    'unknown-skill-file', 'missing-runtime', 'bad-native-module',
  ]) {
    const checkout = directory(temporary, `pack-defect-${defect}-`);
    copyBuild(checkout);
    if (defect === 'missing-root') fs.unlinkSync(path.join(checkout, 'LICENSE'));
    if (defect === 'missing-skill') fs.unlinkSync(path.join(checkout, 'skills/workrelay/LICENSE'));
    if (defect === 'mismatched') fs.appendFileSync(path.join(checkout, 'skills/workrelay/LICENSE'), '\nchanged\n');
    if (defect === 'missing-package-readme-ko') fs.unlinkSync(path.join(checkout, 'packages/workrelay/README.ko.md'));
    if (defect === 'missing-skill-doc-ko') fs.unlinkSync(path.join(checkout, 'skills/workrelay/references/merge.ko.md'));
    if (defect === 'unknown-skill-file') fs.writeFileSync(path.join(checkout, 'skills/workrelay/unlisted.md'), 'unlisted');
    if (defect === 'missing-runtime') fs.unlinkSync(path.join(checkout, '.candidate/qualification/workrelay.cjs'));
    if (defect === 'bad-native-module') fs.writeFileSync(path.join(checkout, '.candidate/qualification/flock.node'), 'invalid');

    const output = path.join(checkout, 'output');
    const result = run(process.execPath,
      [path.join(checkout, 'scripts/pack-workrelay.cjs'), '--out-dir', output],
      { cwd: checkout, env: isolatedEnvironment(path.join(checkout, 'home')) });
    rejected(result);
    if (defect === 'missing-skill-doc-ko') {
      assert.match(result.stderr, /Canonical skill file set mismatch.*missing: references\/merge\.ko\.md/);
    } else if (defect === 'unknown-skill-file') {
      assert.match(result.stderr, /Canonical skill file set mismatch.*unexpected: unlisted\.md/);
    } else if (defect === 'missing-runtime') {
      assert.match(result.stderr, /Missing package input.*workrelay\.cjs/);
    } else if (defect === 'bad-native-module') {
      assert.match(result.stderr, /Mismatched build receipt/);
    } else {
      assert.match(result.stderr, /Missing package input|license notices must match exactly/);
    }
    assert.ok(!fs.existsSync(output) || fs.readdirSync(output).length === 0,
      `${defect} created a package artifact`);
  }
});

for (const selection of [...hosts, 'both']) {
  const selected = selection === 'both' ? hosts : [selection];

  test(`init --agent ${selection} installs the unchanged payload only for the selected hosts`, () => {
    const f = fixture();
    const stdout = success(f.init(['--agent', selection]));
    for (const host of hosts) {
      const invocation = host === 'codex' ? '$workrelay' : '/workrelay';
      // A full installed path also contains '/workrelay', but is not a chat hint.
      const chatHints = stdout.split(/\s+/);
      if (selected.includes(host)) {
        checkCanonicalSkill(f.destination(host));
        assert.ok(chatHints.includes(invocation), `installation did not show ${invocation}`);
      } else {
        assert.ok(!fs.existsSync(path.join(f.home, configDir[host])), `touched unselected host ${host}`);
        assert.ok(!chatHints.includes(invocation), `installation showed unselected ${invocation}`);
      }
    }
  });

  test(`reinstalling --agent ${selection} is a filesystem no-op`, () => {
    const f = fixture();
    success(f.init(['--agent', selection]));
    const before = snapshot(f.home);
    success(f.init(['--agent', selection]));
    assert.deepEqual(snapshot(f.home), before);
  });
}

test('installing both hosts succeeds with a PATH containing only Node', () => {
  const f = fixture();
  const nodeOnly = path.join(f.cwd, 'node-only');
  fs.mkdirSync(nodeOnly);
  fs.symlinkSync(process.execPath, path.join(nodeOnly, 'node'));
  f.env.PATH = nodeOnly;
  success(f.init(['--agent', 'both']));
  for (const host of hosts) checkCanonicalSkill(f.destination(host));
});

test('a mismatched host declaration rejects the package before changing either config root', () => {
  const f = fixture();
  const incompatible = path.join(f.cwd, 'incompatible-package');
  fs.cpSync(packageRoot, incompatible, { recursive: true });
  const entry = path.join(incompatible, 'bin/workrelay.cjs');
  const manifestPath = path.join(incompatible, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const [key, value] of [
    ['os', process.platform === 'darwin' ? ['linux'] : ['darwin']],
    ['cpu', process.arch === 'arm64' ? ['x64'] : ['arm64']],
  ]) {
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, [key]: value }));
    const result = run(process.execPath, [entry, 'init', '--agent', 'both'], { cwd: f.cwd, env: f.env });
    rejected(result);
    assert.match(result.stderr, /플랫폼|아키텍처/);
    assert.deepEqual(fs.readdirSync(f.home), []);
  }
});

test('an unloadable native module fails before initializing either host', () => {
  const f = fixture();
  const broken = path.join(f.cwd, 'broken-package');
  fs.cpSync(packageRoot, broken, { recursive: true });
  fs.writeFileSync(path.join(broken, 'skills/workrelay/runtime/flock.node'), 'invalid');
  const result = run(process.execPath, [path.join(broken, 'bin/workrelay.cjs'), 'init', '--agent', 'both'],
    { cwd: f.cwd, env: f.env });
  rejected(result);
  assert.match(result.stderr, /파일 잠금 모듈/);
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('release packaging checks the target and the exact native binary against its own build receipt', () => {
  const { cwd, env } = fixture();
  const prebuilds = directory(cwd, 'native-');
  const build = () => run(process.execPath, [path.join(root, 'scripts/build-lock.cjs'), '--prebuild', prebuilds],
    { cwd, env: { ...env, CC: process.env.CC, WORKRELAY_NODE_INCLUDE: process.env.WORKRELAY_NODE_INCLUDE } });
  success(build());
  const target = path.join(prebuilds, process.platform + '-' + process.arch);
  const binding = path.join(target, 'flock.node');
  const { inputs, verifyPrebuild } = require('../scripts/build-receipt.cjs');
  const source = inputs();
  verifyPrebuild(target, source, binding);
  assert.throws(() => verifyPrebuild(target, { ...source, arch: 'other' }, binding), /receipt/);
  rejected(build());
  fs.appendFileSync(binding, 'changed');
  assert.throws(() => verifyPrebuild(target, source, binding), /receipt/);
  const output = directory(cwd, 'packed-');
  rejected(run(process.execPath, [path.join(root, 'scripts/pack-workrelay.cjs'),
    '--out-dir', output, '--prebuilds', prebuilds], { cwd, env }));
  assert.deepEqual(fs.readdirSync(output), []);
});

test('multi-platform init selects one binding for both hosts and never falls back to another target', () => {
  const f = fixture();
  const pkg = path.join(f.cwd, 'multi');
  fs.cpSync(packageRoot, pkg, { recursive: true });
  const entry = path.join(pkg, 'bin/workrelay.cjs');
  const init = () => run(process.execPath, [entry, 'init', '--agent', 'both'], f);
  const manifest = path.join(pkg, 'package.json');
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)),
    os: ['darwin', 'linux'], cpu: ['arm64', 'x64'] }));
  const folder = path.join(pkg, 'prebuilds');
  fs.mkdirSync(folder);
  const local = path.join(pkg, 'skills/workrelay/runtime/flock.node');
  const selected = path.join(folder, process.platform + '-' + process.arch + '.node');
  const other = path.join(folder, 'other.node');
  fs.renameSync(local, other);
  rejected(init());
  fs.symlinkSync(other, selected);
  rejected(init());
  fs.unlinkSync(selected);
  fs.writeFileSync(selected, 'bad binding');
  rejected(init());
  assert.deepEqual(fs.readdirSync(f.home), []);
  fs.copyFileSync(other, selected);
  success(init());
  for (const host of hosts) checkCanonicalSkill(f.destination(host));
  const installed = snapshot(f.home);
  success(init());
  assert.deepEqual(snapshot(f.home), installed);
  fs.appendFileSync(path.join(f.destination('claude-code'), 'runtime/flock.node'), 'changed');
  const edited = snapshot(f.home);
  rejected(init());
  assert.deepEqual(snapshot(f.home), edited);
});

for (const host of hosts) {
  test(`the ${host} installation records a private first request without granting publication`, () => {
    const f = fixture();
    success(f.init(['--agent', host]));
    const skill = f.destination(host);
    const scenario = path.join(f.cwd, 'private-settings');
    const records = path.join(scenario, 'records');
    fs.mkdirSync(records, { recursive: true, mode: 0o700 });
    const profile = path.join(scenario, 'profile.json');
    fs.copyFileSync(path.join(skill, 'assets', 'document-review.example.json'), profile);
    const original = 'Review this README but preserve the original.\n';
    const runtime = path.join(skill, 'runtime', 'workrelay.cjs');
    const receipt = JSON.parse(success(run(process.execPath, [
      runtime, 'intake', '--profile', profile,
      '--task', 'first-request', '--chat', '--record',
    ], { cwd: scenario, env: f.env, input: original })));
    assert.equal(receipt.source.type, 'chat');
    assert.equal(receipt.source.sha256, createHash('sha256').update(original).digest('hex'));
    assert.equal(receipt.destination, null);
    assert.equal(receipt.publicationAuthority, 'not_granted');
    const stored = path.join(records, 'first-request.intake.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(stored)), receipt);
    assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
    const inspect = () => JSON.parse(success(run(process.execPath, [
      runtime, 'status', '--intake', stored,
    ], { cwd: scenario, env: f.env })));
    const before = snapshot(records);
    assert.equal(inspect().actions.handoff.status, 'blocked');
    assert.deepEqual(snapshot(records), before);
    success(run(process.execPath, [runtime, 'route', '--intake', stored],
      { cwd: scenario, env: f.env }));
    assert.equal(inspect().state.route, 'valid');
  });
}

test('both preflights the Claude Code conflict before writing anything to Codex', () => {
  const f = fixture();
  const existing = f.destination('claude-code');
  fs.mkdirSync(existing, { recursive: true });
  const userFile = path.join(existing, 'SKILL.md');
  fs.writeFileSync(userFile, 'my unrelated skill\n');
  const before = snapshot(f.home);
  rejected(f.init(['--agent', 'both']));
  assert.deepEqual(snapshot(f.home), before);
  assert.ok(!fs.existsSync(f.destination('codex')));
});

test('a modified file in a prior installation is not rewritten', () => {
  const f = fixture();
  success(f.init(['--agent', 'codex']));
  fs.appendFileSync(path.join(f.destination('codex'), 'SKILL.md'), '\nLocal changes\n');
  const before = snapshot(f.home);
  rejected(f.init(['--agent', 'codex']));
  assert.deepEqual(snapshot(f.home), before);
});

test('extra files in a prior installation are preserved', () => {
  const f = fixture();
  success(f.init(['--agent', 'codex']));
  fs.writeFileSync(path.join(f.destination('codex'), 'my-notes.txt'), 'local private content\n');
  const before = snapshot(f.home);
  rejected(f.init(['--agent', 'codex']));
  assert.deepEqual(snapshot(f.home), before);
});

test('GitHub CLI source metadata is not silently rewritten during migration', () => {
  const f = fixture();
  success(f.init(['--agent', 'claude-code']));
  const skill = path.join(f.destination('claude-code'), 'SKILL.md');
  const original = fs.readFileSync(skill, 'utf8');
  assert.ok(original.startsWith('---\n'));
  fs.writeFileSync(skill, original.replace('---\n', '---\nmetadata:\n  github-ref: refs/tags/v1.0.0-beta.1\n'));
  const before = snapshot(f.home);
  rejected(f.init(['--agent', 'claude-code']));
  assert.deepEqual(snapshot(f.home), before);
});

test('an existing destination symlink is not traversed or replaced', () => {
  const f = fixture();
  const destination = f.destination('codex');
  const outside = path.join(f.cwd, 'link-target');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'SKILL.md'), 'do not follow the link\n');
  fs.symlinkSync(outside, destination, 'dir');
  const before = snapshot(f.cwd);
  rejected(f.init(['--agent', 'codex']));
  assert.deepEqual(snapshot(f.cwd), before);
});

test('both respects custom host config roots without changing the default locations', () => {
  const f = fixture();
  const codex = f.env.CODEX_HOME = path.join(f.cwd, 'custom config', 'codex');
  const claude = f.env.CLAUDE_CONFIG_DIR = path.join(f.cwd, 'custom config', 'claude');
  for (const dir of [codex, claude]) fs.mkdirSync(dir, { recursive: true });
  const settings = [path.join(codex, 'config.toml'), path.join(claude, 'settings.json')];
  settings.forEach((name) => fs.writeFileSync(name, 'sentinel\n'));
  success(f.init(['--agent', 'both']));
  checkCanonicalSkill(path.join(codex, 'skills', 'workrelay'));
  checkCanonicalSkill(path.join(claude, 'skills', 'workrelay'));
  for (const host of hosts) assert.ok(!fs.existsSync(f.destination(host)));
  for (const name of settings) assert.equal(fs.readFileSync(name, 'utf8'), 'sentinel\n');
});

function assertSharedInstall(f) {
  const hints = success(f.init(['--agent', 'both'])).split(/\s+/);
  assert.ok(hints.includes('$workrelay') && hints.includes('/workrelay'));
  const codex = path.join(f.env.CODEX_HOME, 'skills', 'workrelay');
  const claude = path.join(f.env.CLAUDE_CONFIG_DIR, 'skills', 'workrelay');
  assert.equal(fs.realpathSync(codex), fs.realpathSync(claude));
  assert.deepEqual(fs.readdirSync(path.dirname(codex)), ['workrelay']);
  checkCanonicalSkill(codex);
}

test('both shares one skill payload when the host config roots are the same', () => {
  const f = fixture();
  f.env.CODEX_HOME = f.env.CLAUDE_CONFIG_DIR = path.join(f.cwd, 'shared config');
  assertSharedInstall(f);
});

test('both rejects nested destinations without writing either installation', () => {
  const f = fixture();
  f.env.CODEX_HOME = path.join(f.cwd, 'codex-config');
  f.env.CLAUDE_CONFIG_DIR = path.join(f.env.CODEX_HOME, 'skills', 'workrelay', 'nested config');
  const before = snapshot(f.cwd);
  rejected(f.init(['--agent', 'both']));
  assert.deepEqual(snapshot(f.cwd), before);
});

const macTempAlias = process.platform === 'darwin' && fs.realpathSync('/tmp') === '/private/tmp';

function macAliasFixture(context) {
  const f = fixture('/private/tmp');
  context.after(() => fs.rmSync(f.cwd, { recursive: true, force: true }));
  const alias = path.join('/tmp', path.basename(f.cwd));
  assert.equal(fs.realpathSync(alias), fs.realpathSync(f.cwd));
  return { f, alias };
}

test('both shares an installation reached via the macOS temporary directory alias',
  { skip: !macTempAlias }, (context) => {
    const { f, alias } = macAliasFixture(context);
    f.env.CODEX_HOME = path.join(f.cwd, 'shared config');
    f.env.CLAUDE_CONFIG_DIR = path.join(alias, 'shared config');
    assertSharedInstall(f);
  });

test('both detects nested destinations across the macOS temporary directory alias',
  { skip: !macTempAlias }, (context) => {
    const { f, alias } = macAliasFixture(context);
    f.env.CODEX_HOME = path.join(f.cwd, 'codex-config');
    f.env.CLAUDE_CONFIG_DIR = path.join(alias, 'codex-config', 'skills', 'workrelay', 'nested config');
    const before = snapshot(f.cwd);
    rejected(f.init(['--agent', 'both']));
    assert.deepEqual(snapshot(f.cwd), before);
  });

test('both rejects case-variant nesting before either macOS config root exists',
  { skip: process.platform !== 'darwin' }, () => {
    const f = fixture();
    f.env.CODEX_HOME = path.join(f.cwd, 'casefixture');
    f.env.CLAUDE_CONFIG_DIR = path.join(f.cwd, 'CASEFIXTURE', 'SKILLS', 'WORKRELAY', 'nested');
    const before = snapshot(f.cwd);
    rejected(f.init(['--agent', 'both']));
    assert.deepEqual(snapshot(f.cwd), before);
  });

test('an invalid host is rejected without writing', () => {
  const f = fixture();
  rejected(f.init(['--agent', 'invalid-host']));
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('piped input without --agent does not silently choose a host', () => {
  const f = fixture();
  rejected(f.init([], '3\n'));
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('tarball bytes do not depend on checkout read permissions', () => {
  const f = fixture();
  const artifacts = [];
  for (const [label, mask] of [['shared', 0o022], ['private', 0o077]]) {
    const checkout = path.join(f.cwd, label);
    fs.mkdirSync(checkout);
    copyBuild(checkout);
    for (const name of files(checkout)) {
      const file = path.join(checkout, name);
      const executable = fs.statSync(file).mode & 0o100;
      fs.chmodSync(file, (executable ? 0o777 : 0o666) & ~mask);
    }
    const output = path.join(f.cwd, label + '-output');
    success(run(process.execPath, [path.join(checkout, 'scripts/pack-workrelay.cjs'), '--out-dir', output],
      { cwd: checkout, env: f.env }));
    artifacts.push(createHash('sha512').update(fs.readFileSync(path.join(output, `workrelay-${packagedVersion}.tgz`))).digest('hex'));
  }
  assert.equal(artifacts[0], artifacts[1], 'identical Git trees must pack to the same bytes');
});
