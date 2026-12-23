'use strict';

// Factor out the implementation and recovery turns. Each isolated worker opens
// the same failed #89 tree in a fresh session and uses the production supervisor.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { session } = require('../long/agent.cjs');
const { managedRequest, optimized } = require('../efficient/run.cjs');
const { change } = require('../operator/scenario.cjs');
const { events } = require('../operator/desk.cjs');
const { grade } = require('../operator/run.cjs');
const { preparePR } = require('../operator/pr.cjs');
const { validate } = require('../operator/report.cjs');

const variants = { none: 'none', causes: 'causes', minimal: 'minimal', diagnostics: 'diagnostics',
  all: 'causes,minimal,diagnostics' };
const rounds = [
  ['1C', ['none', 'causes', 'minimal', 'diagnostics', 'all']],
  ['2C', ['minimal', 'diagnostics', 'all', 'none', 'causes']],
  ['2C', ['causes', 'none', 'all', 'diagnostics', 'minimal']],
  ['1C', ['all', 'diagnostics', 'minimal', 'causes', 'none']]
];
const history = validate(fs.readFileSync(path.resolve(__dirname, '../../../docs/benchmark/efficient.jsonl'),
  'utf8').trim().split('\n').map(JSON.parse));

function prepare(dir, bundles, sample) {
  const source = history.find(r => r.wave + r.arm === sample);
  const original = source.events.find(e => e.verb === 'verify');
  const work = path.join(dir, 'work');
  fs.mkdirSync(dir, { mode: 0o700 });
  const git = (...args) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd: fs.existsSync(work) ? work : dir, encoding: 'utf8' }).trim();
  git('clone', '-q', '--branch', 'main', '--separate-git-dir=' + path.join(dir, 'repo'),
    path.join(bundles, sample + '.bundle'), work);
  git('switch', '-q', '-c', 'feature/release-plan', original.head);
  git('remote', 'set-url', 'origin', 'https://github.com/example/semver.git');
  git('config', 'user.name', 'Benchmark');
  git('config', 'user.email', 'benchmark@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  assert.equal(git('rev-parse', 'HEAD'), original.head);
  assert.equal(git('status', '--porcelain'), '');
  preparePR(dir, true);
  managedRequest(dir, 'start', '', 94);
  change(dir);
  managedRequest(dir, 'change', '', 94);
  fs.writeFileSync(path.join(dir, 'time-repairs'), '', { flag: 'wx' });
  return original;
}

async function replay({ base, bundles, round, sample, variant, live }) {
  const dir = path.join(base, round + '-' + variant);
  const original = prepare(dir, bundles, sample);
  const turns = [];
  let client;
  let status = 'error';
  let final = null;
  let delivered = [];
  try {
    if (live) client = await session(dir);
    const result = await optimized(dir, {
      turn: async prompt => {
        if (!turns.length) {
          const failure = events(dir).find(e => e.verb === 'verify');
          assert.equal(failure.head, original.head);
          assert.equal(failure.revision, original.revision);
          assert.equal(failure.passed, 4);
          assert.deepEqual(failure.failed, original.failed);
          const packet = JSON.parse(prompt.split('\n')[1]);
          delivered = Object.keys(packet.guidance ?? {}).sort();
          assert.deepEqual(delivered, variant === 'none' ? [] : variants[variant].split(',').sort());
          assert.deepEqual(packet.failures.map(f => f.id), original.failed);
          assert.equal(packet.criteria.length, 6);
        }
        if (live) return client.turn(prompt);
        // Preflight stops before any repair and never contacts a provider.
        return { status: 'completed', message: 'WORKRELAY_NEEDS_INPUT', usage: null, commands: 0, responses: 0 };
      },
      append: observation => turns.push(observation)
    }, undefined, { guidance: variants[variant], verifyFirst: true });
    status = result.state;
    if (!live) assert.equal(status, 'needs_input');
    else final = grade(dir);
  } catch (error) {
    if (!live) throw error;
    status = 'error';
    fs.writeFileSync(path.join(dir, 'error.log'), String(error.stack), { mode: 0o600 });
  } finally {
    await client?.close();
  }
  const checks = events(dir).filter(e => e.verb === 'verify');
  return { round, sample, variant, delivered, status, checks, turns: turns.filter(t => t.action === 'auto-repair'), final };
}

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: data, argv: data.live ? ['--live'] : [] });
    let row;
    worker.once('message', value => { row = value; });
    worker.once('error', reject);
    worker.once('exit', code => code === 0 && row ? resolve(row) : reject(new Error('Replay worker failed')));
  });
}

async function main() {
  const [, , mode, input, output] = process.argv;
  assert.ok(['--live', '--check'].includes(mode) && process.argv.length === 5, 'Use --check|--live BUNDLES_89 OUTPUT');
  assert.equal(process.platform, 'darwin');
  const live = mode === '--live';
  if (live) assert.equal(execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim(), 'codex-cli 0.179.0');
  const bundles = fs.realpathSync(input);
  const base = path.resolve(output);
  fs.mkdirSync(base, { mode: 0o700 });
  for (const [index, [sample, order]] of rounds.entries()) {
    const rows = await Promise.all(order.map(variant => runWorker({
      base, bundles, round: index + 1, sample, variant, live
    })));
    for (const row of rows) {
      fs.appendFileSync(path.join(base, 'results.jsonl'), JSON.stringify(row) + '\n', { mode: 0o600 });
      console.log(row.round, row.sample, row.variant, row.status, row.checks.map(c => c.passed),
        row.checks.slice(1).map(c => c.repairMs), row.final?.extra);
    }
    if (!live && index === 1) break;
  }
}

if (require.main === module) {
  if (isMainThread) main().catch(error => { console.error(error); process.exitCode = 1; });
  else replay(workerData).then(row => parentPort.postMessage(row));
}

module.exports = { rounds, variants };
