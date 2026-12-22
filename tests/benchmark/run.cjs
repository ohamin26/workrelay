'use strict';

// Opt-in live experiment, never called by npm test. The oracle runs outside the agent checkout.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { schedule, fixture, snapshot, judge, digest } = require('./protocol.cjs');

const root = path.resolve(__dirname, '../..');
const release = '8d612ba3544aac427690488e4341ffe0166abc60';
const flags = ['--no-daemon', '-a', 'never', 'exec', '--ignore-user-config', '--ignore-rules',
  '--disable', 'hooks', '--disable', 'apps', '--disable', 'plugins', '--disable', 'multi_agent',
  '--ephemeral', '--sandbox', 'workspace-write', '-c', 'project_doc_max_bytes=0',
  '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="low"', '--json'];

function command(cwd, name, args, options = {}) {
  const result = spawnSync(name, args, { cwd, encoding: 'utf8', ...options });
  if (result.error || result.status !== 0) throw new Error(result.error?.code ?? name);
  return result.stdout.trim();
}

function prepare(dir, files) {
  fs.mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const git = (...args) => command(dir, 'git', args);
  git('init', '-q', '-b', 'main', '--object-format=sha1');
  git('add', '--', ...Object.keys(files));
  const date = '2026-01-01T00:00:00Z';
  const identity = { NAME: 'Fixture', EMAIL: 'fixture@example.invalid', DATE: date };
  const env = { ...process.env };
  for (const role of ['AUTHOR', 'COMMITTER']) {
    for (const [key, value] of Object.entries(identity)) env['GIT_' + role + '_' + key] = value;
  }
  command(dir, 'git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture'], { env });
  if (git('status', '--porcelain')) throw new Error('dirty fixture');
  return git('rev-parse', 'HEAD');
}

function object(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

function schema(plan) {
  const fields = { done: { type: 'boolean' } };
  if (plan) {
    const check = object({ status: { type: 'string', enum: ['pass', 'fail', 'unverified'] },
      observation: { type: 'string' } });
    fields.checks = object(Object.fromEntries(plan.criteria.map(({ id }) => [id, check])));
  }
  return object(fields);
}

function relay(dir, run, spec) {
  const intake = path.join(dir, 'records', 'sample.intake.json');
  fs.mkdirSync(path.dirname(intake), { mode: 0o700 });
  function write(name, value) {
    const file = path.join(dir, name + '.json');
    fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    return file;
  }
  function helper(name, ...args) {
    return JSON.parse(run('ruby', [path.join(root, 'skills/workrelay/scripts', name + '.rb'), ...args]));
  }
  const method = 'Check the final files against the request.';
  const profile = write('profile', {
    schemaVersion: 1, id: 'benchmark', version: '1', sources: ['file'],
    workspace: { mode: 'current', path: 'work' }, recordsDir: 'records',
    roles: { implementer: 'native', verifier: 'native' },
    verification: [{ method, outcome: spec.requirements[0] }]
  });
  helper('intake', '--profile', profile, '--task', 'sample', '--file', 'request.txt', '--record');
  const criteria = write('criteria', [
    ...spec.requirements.slice(1).map((outcome, i) => ({
      id: i === 0 ? 'second' : 'item-' + (i + 2), kind: 'behavior', required: true, method, outcome
    })),
    { id: 'scope', kind: 'scope', required: true, method, outcome: spec.scope }
  ]);
  const plan = helper('verify', 'plan', '--intake', intake, '--criteria', criteria);
  if (helper('route', '--intake', intake).status !== 'ready') throw new Error('route');
  function record(answer, revision) {
    const checks = plan.criteria.map(({ id }) => {
      const { status, observation } = answer.checks[id];
      const key = status === 'unverified' ? 'reason' : 'evidence';
      return { id, status, [key]: observation.trim().replace(/\s+/g, ' ') };
    });
    const done = answer.done && checks.every(check => check.status === 'pass');
    const results = write('results', { planSha256: plan.planSha256, revision, checks,
      state: done ? 'completed' : 'blocked', nextAction: done ? '' : 'Review unmet criteria.' });
    helper('verify', 'record', '--intake', intake, '--run', 'one', '--results', results);
    return helper('status', '--intake', intake, '--run', 'one').state.run;
  }
  return { plan, record };
}

function usage(stdout) {
  const totals = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 };
  let seen = false;
  for (const line of stdout.split('\n').filter(Boolean)) {
    let event;
    try { event = JSON.parse(line); } catch { return null; }
    if (event.type !== 'turn.completed') continue;
    for (const key of Object.keys(totals)) {
      const count = event.usage?.[key];
      if (!Number.isSafeInteger(count) || count < 0) return null;
      totals[key] += count;
    }
    seen = true;
  }
  return seen ? totals : null;
}

function trial(dir, slot) {
  const work = path.join(dir, 'work');
  const spec = fixture(slot.task);
  const initial = prepare(work, spec.files);
  const before = snapshot(work);
  const row = { ...slot, initial, input: digest(before), outcome: 'ok', claim: null, usage: null, relay: null };
  const start = performance.now();
  const remaining = () => {
    const ms = Math.ceil(180000 - (performance.now() - start));
    if (ms <= 0) throw new Error('ETIMEDOUT');
    return { timeout: ms, killSignal: 'SIGKILL' };
  };
  const run = (name, args) => command(work, name, args, remaining());
  try {
    const flow = slot.arm === 'B' ? relay(dir, run, spec) : null;
    let input = 'Complete request.txt in the current directory. Check your work. Do not use external skills, network, other directories or git writes. Set done true only if all requirements are satisfied.';
    if (flow) input += '\nUse this frozen WorkRelay plan. Report one short concrete observation or reason per criterion:\n' +
      JSON.stringify(flow.plan.criteria);
    const response = path.join(dir, 'answer.json');
    const format = path.join(dir, 'format.json');
    fs.writeFileSync(format, JSON.stringify(schema(flow?.plan)));
    const agent = spawnSync('codex', [...flags, '--output-schema', format, '-o', response, '-'],
      { cwd: work, input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...remaining() });
    row.usage = usage(agent.stdout ?? '');
    if (agent.error || agent.status !== 0) throw new Error(agent.error?.code ?? 'codex');
    const answer = JSON.parse(fs.readFileSync(response, 'utf8'));
    if (typeof answer.done !== 'boolean') throw new Error('response');
    row.claim = answer.done;
    if (flow) row.relay = flow.record(answer, digest(snapshot(work)));
  } catch (err) {
    row.outcome = err.message === 'ETIMEDOUT' ? 'timeout' :
      (['codex', 'ruby', 'route', 'response'].includes(err.message) ? err.message : 'error');
  }
  row.ms = Math.round(performance.now() - start);
  if (row.ms > 180000) row.outcome = 'timeout';
  return { ...row, ...judge(slot.task, before, snapshot(work)) };
}

function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') throw new Error('Use --live for 12 metered Codex calls.');
  if (command(root, 'codex', ['--version']) !== 'codex-cli 0.178.0') throw new Error('Check CLI version.');
  command(root, 'git', ['diff', '--exit-code', release, '--', 'skills/workrelay']);
  const known = new Set(command(root, 'git', ['ls-tree', '-r', '--name-only', release, 'skills/workrelay']).split('\n'));
  for (const file of fs.readdirSync(path.join(root, 'skills/workrelay'), { recursive: true, withFileTypes: true })) {
    const name = path.relative(root, path.join(file.parentPath, file.name));
    if (!file.isDirectory() && !known.has(name)) throw new Error('Unexpected skill file.');
  }
  for (const slot of schedule) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bench-')));
    try { console.log(JSON.stringify(trial(dir, slot))); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
}

if (require.main === module) main();
module.exports = { prepare, relay, usage, schema };
