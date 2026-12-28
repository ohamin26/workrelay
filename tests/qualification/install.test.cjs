'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { assertIsolated, buildPackage, candidates, executable, hosts, installed, inventory, links, mkdir,
  project, scratch, unpack } = require('./install-support.cjs');

const original = 'Check the installed candidate. 원문 보존\r\n';
const expectedReport = 'Independent validation reads this report.\n';
const needs = ['profile-1', 'scope'];

function write(file, value, mode = 0o600) {
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value) + '\n', { mode });
  return file;
}

function checked(file, args, options, expected = 0) {
  const result = spawnSync(file, args, { ...options, encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  if (expected === 'nonzero') assert.notEqual(result.status, 0, result.stdout + result.stderr);
  else assert.equal(result.status, expected, result.stdout + result.stderr);
  return result;
}

function npmInstall(npm, archive, agent, home, bin, cache, expected = 0) {
  const env = {
    HOME: home, PATH: bin, LANG: 'C', npm_config_cache: cache, npm_config_prefix: path.join(home, 'npm'),
    npm_config_offline: 'true', npm_config_update_notifier: 'false', npm_config_fund: 'false',
    npm_config_audit: 'false', npm_config_userconfig: path.join(home, 'candidate-user.npmrc'),
    npm_config_globalconfig: path.join(home, 'candidate-global.npmrc'), npm_config_script_shell: '/bin/sh',
  };
  const args = ['--no-global-search-paths', npm, 'exec', '--offline', '--ignore-scripts', '--yes',
    '--package', archive, '--', 'workrelay', 'init', '--agent', agent];
  return checked(process.execPath, args, { env, cwd: home }, expected);
}

function packageFiles(candidate, root, release) {
  const folder = unpack(candidate, path.join(root, 'unpacked'));
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'workrelay');
  assert.equal(Object.hasOwn(manifest, 'private'), false);
  assert.equal(manifest.version, require('../../packages/workrelay/package.json').version);
  assert.deepEqual(manifest.os, release ? ['darwin', 'linux'] : [process.platform]);
  assert.deepEqual(manifest.cpu, release ? ['arm64', 'x64'] : [process.arch]);
  for (const key of ['scripts', 'dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']) {
    assert.equal(Object.hasOwn(manifest, key), false);
  }
  const payload = path.join(folder, 'skills/workrelay');
  const inventoryMap = inventory(payload);
  if (release) {
    const bindings = inventory(path.join(folder, 'prebuilds'));
    assert.deepEqual(Object.keys(bindings), ['darwin-arm64.node', 'darwin-x64.node', 'linux-arm64.node', 'linux-x64.node']);
    assert.equal(Object.hasOwn(inventoryMap, 'runtime/flock.node'), false);
    inventoryMap['runtime/flock.node'] = bindings[process.platform + '-' + process.arch + '.node'];
  }
  assert.deepEqual(Object.keys(inventoryMap).filter(file => file.startsWith('runtime/')).sort(), [
    'runtime/NOTICE.txt', 'runtime/flock.node', 'runtime/workrelay.cjs',
  ]);
  assert.equal(Object.keys(inventoryMap).some(file => /\.rb$/.test(file)), false);
  const notice = fs.readFileSync(path.join(payload, 'runtime/NOTICE.txt'), 'utf8');
  assert.match(notice, /^No bundled third-party modules\./);
  const bundle = fs.readFileSync(path.join(payload, 'runtime/workrelay.cjs'), 'utf8');
  assert.equal(bundle.includes(project), false);
  for (const guide of ['SKILL.md', 'SKILL.ko.md']) {
    const text = fs.readFileSync(path.join(payload, guide), 'utf8');
    assert.match(text, /node "\$SKILL_DIR\/runtime\/workrelay\.cjs" verify plan/);
    assert.doesNotMatch(text, /ruby "\$SKILL_DIR/);
  }
  fs.rmSync(path.dirname(folder), { recursive: true });
  return inventoryMap;
}

function binaryFixture(runtime, home, provider) {
  const root = mkdir(path.join(home, 'local-' + provider));
  const workspace = mkdir(path.join(root, 'checkout'));
  const records = mkdir(path.join(root, 'records'));
  const trace = path.join(root, 'calls.ndjson');
  const gate = path.join(root, 'release-worker');
  const gitPath = executable('git');
  const bin = links(path.join(root, 'bin'), { git: gitPath });
  const env = {
    HOME: home, PATH: bin, LANG: 'C', TZ: 'UTC', NODE_OPTIONS: '--no-global-search-paths',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: '',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    WORKRELAY_TEST_GATE: gate, WORKRELAY_TEST_TRACE: trace,
  };
  const worker = `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const packet = JSON.parse(fs.readFileSync(0, 'utf8').trimEnd().split('\\n').at(-1));
const trace = process.env.WORKRELAY_TEST_TRACE;
const gate = process.env.WORKRELAY_TEST_GATE;
const provider = ${JSON.stringify(provider)};
assert.equal(packet.stage, 'work');
assert.equal(packet.request, ${JSON.stringify(original)});
assert.deepEqual(packet.criteria.map(row => row.id), ${JSON.stringify(needs)});
const session = randomUUID();
const line = value => console.log(JSON.stringify(value));
if (provider === 'codex') {
  line({ type: 'thread.started', thread_id: session });
  line({ type: 'item.started', item: { type: 'agent_message' } });
}
fs.appendFileSync(trace, JSON.stringify({ stage: 'work', provider, pid: process.pid }) + '\\n', { mode: 0o600 });
const deadline = Date.now() + 12000;
const timer = setInterval(() => {
  if (Date.now() > deadline) process.exit(1);
  if (!fs.existsSync(gate)) return;
  clearInterval(timer);
  if (provider === 'codex') {
    line({ type: 'item.completed', item: { type: 'agent_message', text: 'WORKRELAY_DONE' } });
    line({ type: 'turn.completed' });
  } else {
    line({ type: 'result', subtype: 'success', is_error: false, result: 'WORKRELAY_DONE',
      session_id: session, permission_denials: [] });
  }
}, 15);
`;
  write(path.join(bin, provider), worker, 0o700);
  const validator = write(path.join(root, 'independent-check'), `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { run, revision, criteria } = JSON.parse(fs.readFileSync(0, 'utf8'));
assert.deepEqual(criteria.map(row => row.id), ${JSON.stringify(needs)});
assert.equal(fs.readFileSync('report.md', 'utf8'), ${JSON.stringify(expectedReport)});
fs.appendFileSync(process.env.WORKRELAY_TEST_TRACE, JSON.stringify({ stage: 'verify', run, revision }) + '\\n', { mode: 0o600 });
console.log(JSON.stringify(criteria.map(({ id }) => ({ id, status: 'pass', source: 'command', evidence: 'Read the report in a separate process.' }))));
`, 0o700);

  const command = (...args) => checked(process.execPath, [runtime, ...args], { cwd: root, env });
  const git = (...args) => checked(gitPath, ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args], { cwd: workspace, env }).stdout.trim();
  git('init', '-qb', 'feature/qualification');
  const report = write(path.join(workspace, 'report.md'), expectedReport);
  git('add', 'report.md');
  git('commit', '-qm', 'Qualification fixture');
  const revision = git('rev-parse', 'HEAD');

  const request = write(path.join(root, 'request.txt'), original);
  const profile = write(path.join(root, 'profile.json'), {
    schemaVersion: 1, id: 'candidate-install', version: '1', sources: ['file'],
    workspace: { mode: 'directory', path: workspace }, recordsDir: records,
    roles: { implementer: 'fixture provider', verifier: 'independent process' },
    verification: [{ method: 'Read report', outcome: 'Report is available' }],
  });
  const criteria = write(path.join(root, 'criteria.json'), [
    { id: 'scope', kind: 'scope', required: true, method: 'Check scope', outcome: 'Only report changed' },
  ]);

  function prepare(task) {
    const data = JSON.parse(command('manage', 'prepare', '--profile', profile, '--task', task,
      '--file', request, '--criteria', criteria, '--record', '--target', 'example/fixture', '--base', 'main').stdout);
    assert.equal(data.status, 'prepared');
    const options = ['--intake', data.intake, '--request', request];
    const notes = { task, decisions: ['Preserve the report'], failures: [], remaining: [],
      additionalRequirements: [], lastCheck: 'Pending', lastRun: null, nextAction: 'Verify the report.' };
    const noteFile = write(path.join(root, task + '-notes.json'), notes);
    assert.equal(JSON.parse(command('manage', 'save', ...options, '--notes', noteFile).stdout).status, 'saved');
    const restored = JSON.parse(command('manage', 'recover', ...options).stdout);
    assert.deepEqual(restored.notes, notes);
    assert.equal(restored.plan.planSha256, data.plan.planSha256);
    return { ...data, options };
  }

  function runSupervisor(options, operation) {
    const proc = spawn(process.execPath, [runtime, 'supervise', operation, ...options, '--provider', provider,
      '--validator', validator, '--access', 'allowed', '--timeout', '15', '--live-verification=off'], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    proc.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    proc.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    const done = once(proc, 'close').then(([code, signal]) => ({ code, signal, stdout, stderr }));
    return { proc, done };
  }

  function events() {
    if (!fs.existsSync(trace)) return [];
    return fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }
  return { root, records, gate, report, revision, prepare, runSupervisor, command, events, env };
}

async function waitUntil(check, description) {
  const cutoff = Date.now() + 8000;
  do {
    const result = check();
    if (result) return result;
    await delay(20);
  } while (Date.now() < cutoff);
  assert.fail(description);
}

async function exercise(home, host, provider) {
  const payload = installed(home, host);
  const runtime = path.join(payload, 'runtime/workrelay.cjs');
  assertIsolated(payload);
  const f = binaryFixture(runtime, home, provider);
  assert.deepEqual(fs.readdirSync(f.env.PATH).sort(), ['git', provider].sort());

  const direct = f.prepare('direct');
  const results = write(path.join(f.root, 'direct-checks.json'), {
    planSha256: direct.plan.planSha256, revision: f.revision, state: 'completed', nextAction: '',
    checks: [{ id: 'profile-1', status: 'pass', evidence: fs.readFileSync(f.report, 'utf8') },
      { id: 'scope', status: 'pass', evidence: 'Confirmed the exact fixture checkout.' }],
  });
  assert.equal(JSON.parse(f.command('verify', 'record', '--intake', direct.intake, '--run', 'first',
    '--results', results).stdout).state, 'completed');

  const supervised = f.prepare('supervised');
  const first = f.runSupervisor(supervised.options, 'run');
  let second;
  try {
    const worker = await waitUntil(() => f.events().find(event => event.stage === 'work'), 'Installed worker did not start.');
    assert.equal(worker.provider, provider);
    await waitUntil(() => fs.readdirSync(f.records).some(name => name.endsWith('.started.json')),
      'The installed witness did not record worker delivery.');
    assert.equal(first.proc.kill('SIGKILL'), true);
    assert.equal((await first.done).signal, 'SIGKILL');
    second = f.runSupervisor(supervised.options, 'resume');
    // Release the original worker after the old supervisor is gone. The new
    // supervisor can attach or read its durable result without dispatching again.
    write(f.gate, 'continue\n');
    const resumed = await second.done;
    assert.equal(resumed.signal, null);
    assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
    const result = JSON.parse(resumed.stdout);
    assert.equal(result.state, 'verified');
    assert.equal(result.provider, provider);
    assert.equal(result.restarts, 0);
    assert.equal(result.liveVerification, false);
    assert.deepEqual(f.events().map(event => event.stage), ['work', 'verify']);
    assert.equal(f.events()[1].revision, f.revision);
    const verification = JSON.parse(fs.readFileSync(path.join(f.records, 'supervised.' + f.events()[1].run + '.verification.json')));
    assert.equal(verification.state, 'completed');
    assert.deepEqual(verification.checks.map(criterion => criterion.id), needs);
    assert.throws(() => process.kill(worker.pid, 0), { code: 'ESRCH' });
  } finally {
    if (!fs.existsSync(f.gate)) write(f.gate, 'stop\n');
    for (const launch of [first, second].filter(Boolean)) {
      if (launch.proc.exitCode === null && launch.proc.signalCode === null) launch.proc.kill('SIGTERM');
      await launch.done;
    }
  }
}

// A release check runs against the exact archive, without rebuilding it on the test host.
const release = process.argv[2];
test(release ? 'install and recover from the specified release archive' :
  'npm installs the default TypeScript runtime and recovers work outside the development tree', { timeout: 180_000 }, async t => {
  const root = scratch();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const archive = release ? path.resolve(release) : buildPackage(path.join(root, 'artifacts'));
  if (!release) {
    const repeat = buildPackage(path.join(root, 'repeat'));
    assert.deepEqual(fs.readFileSync(archive), fs.readFileSync(repeat), 'Default package must be reproducible.');
  }
  const files = packageFiles(archive, root, release);
  const npm = executable('npm');
  const bin = links(path.join(root, 'npm-bin'), { node: process.execPath });
  assert.deepEqual(fs.readdirSync(bin), ['node']);
  const npmCache = path.join(root, 'offline-cache');
  const homeFor = Object.fromEntries(candidates.map(agent => [agent, mkdir(path.join(root, 'home-' + agent))]));
  for (const [agent, home] of Object.entries(homeFor)) {
    const selected = agent === 'both' ? Object.keys(hosts) : [agent];
    const cache = path.join(npmCache, agent);
    npmInstall(npm, archive, agent, home, bin, cache);
    const before = {};
    for (const candidate of Object.keys(hosts)) {
      const payload = installed(home, candidate);
      if (!selected.includes(candidate)) assert.equal(fs.existsSync(payload), false);
      else {
        const actual = inventory(payload);
        // npm's executable-mode mask may vary between teams. Contents and
        // file names are the same and reinstall must preserve their inodes.
        for (const entry of Object.values(actual)) delete entry.mode;
        const expected = Object.fromEntries(Object.entries(files).map(([name, { size, sha256 }]) => [name, { size, sha256 }]));
        assert.deepEqual(actual, expected);
        before[candidate] = inventory(payload, true);
      }
    }
    assert.match(npmInstall(npm, archive, agent, home, bin, cache).stdout, /이미 같은 스킬이 설치되어 있습니다/);
    for (const candidate of selected) assert.deepEqual(inventory(installed(home, candidate), true), before[candidate]);
  }
  const edited = path.join(installed(homeFor.both, 'claude-code'), 'SKILL.md');
  fs.appendFileSync(edited, '\nUser-owned edit.\n');
  const editedState = Object.keys(hosts).map(host => inventory(installed(homeFor.both, host), true));
  assert.match(npmInstall(npm, archive, 'both', homeFor.both, bin, path.join(npmCache, 'both'), 'nonzero').stderr,
    /기존 설치를 변경하지 않았습니다/);
  assert.deepEqual(Object.keys(hosts).map(host => inventory(installed(homeFor.both, host), true)), editedState);

  const upgrade = mkdir(path.join(root, 'home-upgrade'));
  const oldPaths = Object.keys(hosts).map(host => installed(upgrade, host));
  // This fixture represents an existing Ruby-era skill with a different file
  // set. The upgrade test needs its files on disk, not the Ruby interpreter.
  for (const folder of oldPaths) {
    const helpers = mkdir(path.join(folder, 'scripts'));
    write(path.join(folder, 'SKILL.md'), '---\nname: workrelay\n---\n\nLegacy skill installation.\n');
    write(path.join(folder, 'VERSION'), '0.11.0\n');
    write(path.join(helpers, 'verify.rb'), "# Retained legacy fixture for the install guard.\n");
  }
  fs.appendFileSync(path.join(oldPaths[0], 'SKILL.md'), '\nPreserve this legacy user edit.\n');
  const old = oldPaths.map(folder => inventory(folder, true));
  for (const before of old) assert.ok(Object.hasOwn(before, 'scripts/verify.rb'));
  assert.match(npmInstall(npm, archive, 'both', upgrade, bin, path.join(npmCache, 'upgrade'), 'nonzero').stderr,
    /기존 설치를 변경하지 않았습니다/);
  const backups = mkdir(path.join(root, 'legacy-backups'));
  for (const [index, folder] of oldPaths.entries()) {
    assert.deepEqual(inventory(folder, true), old[index]);
    fs.renameSync(folder, path.join(backups, 'skill-' + index));
  }
  npmInstall(npm, archive, 'both', upgrade, bin, path.join(npmCache, 'upgrade'));
  for (const [index, folder] of oldPaths.entries()) {
    assert.ok(fs.existsSync(path.join(folder, 'runtime/workrelay.cjs')));
    assert.deepEqual(inventory(path.join(backups, 'skill-' + index), true), old[index]);
  }

  // No archive, unpacked original, npm cache or ancestor node_modules remains
  // available to the installed runtimes. Fixtures resolve only Git and doubles.
  if (!release) {
    fs.rmSync(path.join(root, 'artifacts'), { recursive: true });
    fs.rmSync(path.join(root, 'repeat'), { recursive: true });
  }
  fs.rmSync(npmCache, { recursive: true });
  fs.rmSync(backups, { recursive: true });
  for (const folder of ['artifacts', 'unpacked', 'repeat', 'offline-cache', 'legacy-backups']) {
    assert.equal(fs.existsSync(path.join(root, folder)), false);
  }
  await exercise(homeFor.codex, 'codex', 'codex');
  await exercise(homeFor['claude-code'], 'claude-code', 'claude');
  await exercise(homeFor.both, 'codex', 'codex');
  await exercise(homeFor.both, 'claude-code', 'claude');
  await exercise(upgrade, 'codex', 'codex');
  await exercise(upgrade, 'claude-code', 'claude');
  t.diagnostic(JSON.stringify({
    node: process.version, os: process.platform, arch: process.arch,
    installers: candidates, idempotentReinstall: true, preservedEdits: true,
    guardedRubyUpgrade: true, installedDirectFlows: 6, supervisorCrashesRecovered: 6,
    providerStarts: 6, independentVerifications: 6, duplicateDispatches: 0, providers: Object.keys(hosts),
  }));
});
