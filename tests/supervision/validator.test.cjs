'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');

const repository = path.resolve(__dirname, '../..');
const bundle = buildSync({
  absWorkingDir: repository,
  stdin: {
    resolveDir: repository, loader: 'ts', contents: `
      export { ManagedProcess, ProcessFailed } from './packages/workrelay/src/providers/process.ts';
      export { VerificationSnapshot, MAX_BYTES } from './packages/workrelay/src/providers/snapshot.ts';
      export { isolationAvailable, runIsolated } from './packages/workrelay/src/providers/isolation.ts';
      export { Validator, InvalidWorkspace } from './packages/workrelay/src/providers/validator.ts';
    `,
  },
  platform: 'node', format: 'cjs', target: 'node22', bundle: true, write: false,
  define: { WORKRELAY_BUILD_VERSION: '"test"' },
}).outputFiles[0].contents;

function git(work, ...args) {
  const { status, stdout, stderr } = spawnSync('git', ['-C', work, ...args], {
    env: {
      PATH: process.env.PATH, HOME: work, GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
    },
    encoding: 'utf8',
  });
  assert.equal(status, 0, stderr);
  return stdout.replace(/\n$/, '');
}

function fixture(t, separate = false) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-validator-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.copyFileSync(path.join(repository, '.candidate/common/flock.node'), path.join(root, 'flock.node'));
  const entry = path.join(root, 'validator.cjs');
  fs.writeFileSync(entry, bundle);
  const { ManagedProcess, VerificationSnapshot, ...api } = require(entry);
  const work = path.join(root, 'work');
  const gitdir = separate ? path.join(root, 'repo') : path.join(work, '.git');
  fs.mkdirSync(work);
  git(work, 'init', '-q', '--initial-branch=main', ...(separate ? ['--separate-git-dir=' + gitdir] : []));
  git(work, 'config', 'user.name', 'WorkRelay fixture');
  git(work, 'config', 'user.email', 'fixture@example.invalid');
  fs.writeFileSync(path.join(work, 'input'), 'source\n');
  fs.writeFileSync(path.join(work, 'script.sh'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(work, '.gitignore'), 'generated\n');
  git(work, 'add', 'input', 'script.sh', '.gitignore');
  git(work, 'commit', '-qm', 'baseline');
  git(work, 'switch', '-qc', 'work/task');
  const worker = new ManagedProcess(work, 20);
  const snapshot = new VerificationSnapshot(work, worker);
  const shell = path.join(root, 'verifier.sh');
  fs.writeFileSync(shell, '#!/bin/sh\nprintf "%s\\n" "[]"\n', { mode: 0o700 });
  return {
    ...api, root, work, gitdir, shell, worker, snapshot, ManagedProcess, VerificationSnapshot,
  };
}

test('snapshot includes staged and unstaged bytes, local history, modes and ignored files', async t => {
  const { snapshot, work, gitdir } = fixture(t, true);
  const input = path.join(work, 'input');
  fs.writeFileSync(input, 'staged\n');
  git(work, 'add', 'input');
  fs.writeFileSync(input, 'unstaged\n');
  fs.writeFileSync(path.join(work, 'generated'), 'ignored file\n');
  fs.writeFileSync(path.join(work, 'not-staged'), 'untracked\n');
  fs.mkdirSync(path.join(work, 'empty'));
  git(work, 'tag', '-am', 'reference', 'tip', 'main');
  git(work, 'config', 'remote.fixture.url', 'https://example.invalid/fixture');
  const index = fs.readFileSync(path.join(gitdir, 'index'));
  const refs = git(work, 'for-each-ref', 'refs/heads', 'refs/tags');
  assert.equal(await snapshot.supported(), true);
  assert.deepEqual(fs.readFileSync(path.join(gitdir, 'index')), index);

  let pathname;
  assert.equal(await snapshot.with(copy => {
    pathname = copy;
    assert.equal(git(copy, 'symbolic-ref', 'HEAD'), 'refs/heads/work/task');
    assert.equal(git(copy, 'status', '--porcelain'), git(work, 'status', '--porcelain'));
    assert.equal(git(copy, 'show', ':input'), 'staged');
    assert.equal(git(copy, 'for-each-ref', 'refs/heads', 'refs/tags'), refs);
    assert.equal(git(copy, 'remote'), '');
    assert.equal(fs.readFileSync(path.join(copy, 'input'), 'utf8'), 'unstaged\n');
    assert.equal(fs.readFileSync(path.join(copy, 'generated'), 'utf8'), 'ignored file\n');
    assert.equal(fs.statSync(path.join(copy, 'empty')).isDirectory(), true);
    assert.equal(fs.statSync(path.join(copy, 'script.sh')).mode & 0o777, 0o511);
    assert.equal(fs.statSync(copy).mode & 0o777, 0o500);
    return 'approved';
  }), 'approved');
  assert.equal(fs.existsSync(pathname), false);

  git(work, 'checkout', '-q', '--detach', 'main');
  await snapshot.with(copy => {
    assert.equal(git(copy, 'rev-parse', 'HEAD'), git(work, 'rev-parse', 'main'));
    assert.equal(git(copy, 'branch', '--show-current'), '');
  });
});

test('snapshot rejects scope and topology exceptions, and detects changes before acceptance', async t => {
  const { root, snapshot, work, gitdir, worker, ProcessFailed, VerificationSnapshot, MAX_BYTES } = fixture(t);
  const unsafe = path.join(work, 'unsafe');
  const outside = path.join(root, 'outside');
  fs.writeFileSync(outside, 'fixture');
  for (const install of [() => fs.symlinkSync(outside, unsafe), () => fs.linkSync(outside, unsafe)]) {
    install();
    assert.equal(await snapshot.supported(), false);
    await assert.rejects(snapshot.with(() => assert.fail('unsafe file reached the validator')), ProcessFailed);
    fs.unlinkSync(unsafe);
  }
  fs.writeFileSync(unsafe, 'local exclusion');
  fs.writeFileSync(path.join(gitdir, 'info/exclude'), 'unsafe\n');
  assert.equal(await snapshot.supported(), false);
  await assert.rejects(snapshot.with(() => assert.fail('local exclusion became untracked')), ProcessFailed);
  fs.unlinkSync(unsafe);
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    git(work, 'update-index', '--' + flag, 'input');
    assert.equal(await snapshot.supported(), false);
    git(work, 'update-index', '--no-' + flag, 'input');
  }
  const input = path.join(work, 'input');
  const original = fs.readFileSync(input);
  let pathname;
  await assert.rejects(snapshot.with(copy => {
    pathname = copy;
    fs.writeFileSync(input, 'temporarily changed');
    fs.writeFileSync(input, original);
  }), ProcessFailed);
  assert.equal(fs.existsSync(pathname), false);
  await assert.rejects(snapshot.with(copy => {
    const head = path.join(copy, '.git/HEAD');
    fs.chmodSync(head, 0o600);
    fs.writeFileSync(head, 'ref: refs/heads/main\n');
  }), ProcessFailed);
  git(work, 'update-index', '--split-index');
  assert.equal(await snapshot.supported(), false);
  git(work, 'update-index', '--no-split-index');
  const linked = path.join(root, 'linked');
  git(work, 'worktree', 'add', '--quiet', '--detach', linked);
  assert.equal(await new VerificationSnapshot(linked, worker).supported(), false);
  const largeObject = path.join(gitdir, 'objects/info/large-fixture');
  fs.closeSync(fs.openSync(largeObject, 'wx', 0o600));
  fs.truncateSync(largeObject, MAX_BYTES);
  assert.equal(await snapshot.supported(), false);
});

test('final validator checks executable identity and includes the staged index in dirty revisions', async t => {
  const { root, work, shell, worker, Validator, InvalidWorkspace } = fixture(t);
  const validator = new Validator(work, shell, worker);
  const head = git(work, 'rev-parse', 'HEAD');
  assert.equal(await validator.liveEnabled('codex', 'off'), false);
  assert.equal(await validator.checkoutHead(), head);
  assert.equal(await validator.revision(), head);
  const request = { run: 'tests', criteria: [], planSha256: '1'.repeat(64) };
  assert.deepEqual(await validator.verify(request), { checks: [], head, revision: head });
  const input = path.join(work, 'input');
  fs.writeFileSync(input, 'staged only\n');
  git(work, 'add', 'input');
  fs.writeFileSync(input, 'kept worktree bytes\n');
  const before = await validator.revision();
  git(work, 'add', 'input');
  assert.notEqual(await validator.revision(), before);
  assert.match(before, /^[0-9a-f]{64}$/);
  const nonCheckout = path.join(root, 'non-checkout');
  fs.mkdirSync(nonCheckout);
  await assert.rejects(new Validator(nonCheckout, shell, worker).checkoutHead(), InvalidWorkspace);
  fs.writeFileSync(shell, '#!/bin/sh\nexit 1\n');
  assert.throws(() => validator.checkIdentity(), /validator changed/);
  await assert.rejects(validator.verify(request), /validator changed/);
  const inner = path.join(work, 'validator.sh');
  fs.copyFileSync(shell, inner);
  assert.throws(() => new Validator(work, inner, worker), /outside the workspace/);
});

test('macOS actually confines a shell validator and child, keeps the original, and deletes scratch', async t => {
  const { root, work, shell, worker, Validator, isolationAvailable, runIsolated } = fixture(t);
  const secret = path.join(root, 'outside');
  fs.writeFileSync(secret, 'private\n');
  const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  fs.writeFileSync(shell, `#!/bin/sh
# workrelay: isolated-v1
set -eu
IFS= read -r source < input
[ "$source" = source ]
[ "\${WORKRELAY_ISOLATED:-}" = 1 ]
[ "$HOME" = "$TMPDIR" ]
[ -z "\${WORKRELAY_TEST_CREDENTIAL:-}" ]
secret=${shellQuote(secret)}
if ( : < "$secret" ) 2>/dev/null || ( : > "$secret" ) 2>/dev/null || ( : > input ) 2>/dev/null; then
  exit 40
fi
/bin/sh -c 'if ( : < "$1" ) 2>/dev/null; then exit 41; fi' sh "$secret"
printf '%s\\n' allowed > "$TMPDIR/check"
printf '%s\\n' '[]'
`);
  if (!await isolationAvailable(shell)) {
    if (process.platform !== 'darwin') {
      await assert.rejects(runIsolated(worker, [shell], '', work), /OS-level validator isolation is unavailable/);
    }
    if (process.env.WORKRELAY_REQUIRE_ISOLATION === '1' && process.platform === 'darwin') {
      assert.fail('macOS validator isolation could not be verified.');
    }
    t.skip('OS sandbox unavailable to this process');
    return;
  }
  const validator = new Validator(work, shell, worker);
  assert.equal(await validator.liveEnabled('codex', 'on'), true);
  const versions = { codex: 'codex-cli 0.179.0', claude: '2.1.357 (Claude Code)' };
  const tested = [];
  const versionStub = {
    checkDeadline: () => worker.checkDeadline(),
    call(argv, input, options) {
      const [name] = argv;
      if (!Object.hasOwn(versions, name)) return worker.call(argv, input, options);
      assert.deepEqual(argv, [name, '--version']);
      tested.push(name);
      return Promise.resolve({ code: 0, signal: null, stdout: versions[name] + '\n' });
    },
  };
  const automatic = new Validator(work, shell, versionStub);
  assert.equal(await automatic.liveEnabled('codex', 'auto'), true);
  assert.equal(await automatic.liveEnabled('claude', 'auto'), true);
  versions.codex = 'codex-cli 0.0.0';
  assert.equal(await automatic.liveEnabled('codex', 'auto'), false);
  assert.deepEqual(tested, ['codex', 'claude', 'codex']);
  fs.symlinkSync(secret, path.join(work, 'unsafe'));
  try {
    assert.equal(await automatic.liveEnabled('claude', 'auto'), false);
    assert.deepEqual(tested, ['codex', 'claude', 'codex']);
    await assert.rejects(automatic.liveEnabled('claude', 'on'), /isolation is unavailable/);
  } finally {
    fs.unlinkSync(path.join(work, 'unsafe'));
  }
  const request = { run: 'tests', criteria: [], planSha256: '1'.repeat(64), provisional: true };
  const previous = process.env.WORKRELAY_TEST_CREDENTIAL;
  process.env.WORKRELAY_TEST_CREDENTIAL = 'fixture credential';
  try {
    assert.deepEqual((await validator.verify(request)).checks, []);
    const scratch = await runIsolated(worker, ['/bin/sh', '-c', 'printf "%s" "$TMPDIR"'], '', work);
    assert.equal(scratch.code, 0);
    assert.match(scratch.stdout, /^\/private\/tmp\/workrelay-validator-/);
    assert.equal(fs.existsSync(scratch.stdout), false);
    assert.equal(fs.readFileSync(secret, 'utf8'), 'private\n');
    assert.equal(fs.readFileSync(path.join(work, 'input'), 'utf8'), 'source\n');
  } finally {
    if (previous === undefined) delete process.env.WORKRELAY_TEST_CREDENTIAL;
    else process.env.WORKRELAY_TEST_CREDENTIAL = previous;
  }
});

const externalRuby = process.env.WORKRELAY_EXTERNAL_RUBY_VALIDATOR;
test('an explicitly selected Homebrew Ruby can run an external isolated validator', {
  skip: !externalRuby || process.platform !== 'darwin',
}, async t => {
  assert.ok(path.isAbsolute(externalRuby), 'Expected an absolute path to the external interpreter.');
  const interpreter = fs.realpathSync(externalRuby);
  assert.match(interpreter, /\/Cellar\/ruby[^/]*\/[\d._]+\/bin\/ruby$/);
  const { root, work, shell, worker, Validator, isolationAvailable } = fixture(t);
  const bin = path.join(root, 'external-bin');
  fs.mkdirSync(bin, { mode: 0o700 });
  fs.symlinkSync(interpreter, path.join(bin, 'ruby'));
  const previousPath = process.env.PATH;
  t.after(() => {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
  });
  process.env.PATH = bin + path.delimiter + (previousPath ?? '');
  fs.writeFileSync(shell, `#!/usr/bin/env ruby
# workrelay: isolated-v1
require 'json'
abort unless ENV['WORKRELAY_ISOLATED'] == '1' && JSON.parse(STDIN.read).key?('criteria')
puts JSON.generate([])
`);
  assert.equal(await isolationAvailable(shell), true, 'Expected macOS validator isolation for this compatibility check.');
  const validator = new Validator(work, shell, worker);
  assert.equal(await validator.liveEnabled('claude', 'on'), true);
  const report = await validator.verify({run:'external', criteria:[], planSha256:'1'.repeat(64), provisional:true});
  assert.deepEqual(report.checks, []);
});
