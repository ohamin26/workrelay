'use strict';

// Metered only with --live. Keep the workspaces private for separate offline grading.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { prepare, relay, schema, usage } = require('../run.cjs');
const { digest } = require('../protocol.cjs');
const { schedule, tasks, guide, source, tree, spec, prompt } = require('./protocol.cjs');

const release = '926556a89a9ddd454fe87464a2359ab9b3921b4f';
const root = path.resolve(__dirname, '../../..');
const limit = 300000;
const flags = ['--no-daemon', '-a', 'never', 'exec', '--ignore-user-config', '--ignore-rules',
  '--disable', 'hooks', '--disable', 'apps', '--disable', 'plugins', '--disable', 'multi_agent',
  '--no-subagents', '--ephemeral', '--sandbox', 'workspace-write', '-c', 'project_doc_max_bytes=0',
  '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="low"', '--json'];

function setup(base, slot) {
  const { task, wave, arm } = slot;
  const dir = path.join(base, wave + '-' + task);
  fs.mkdirSync(dir, { mode: 0o700 });
  const work = path.join(dir, 'work');
  const request = spec(task);
  const files = { ...source(task), 'request.txt': request.request };
  const input = digest(files);
  if (arm === 'B') files['AGENTS.md'] = guide;
  prepare(work, files);
  return { slot, dir, work, request, input };
}

async function trial({ slot, dir, work, request, input }, live) {
  const row = { ...slot, input, outcome: 'ok', claim: null, relay: null, usage: null };
  const start = performance.now();
  function options() {
    const timeout = Math.ceil(limit - (performance.now() - start));
    if (timeout <= 0) throw new Error('ETIMEDOUT');
    return { cwd: work, timeout, killSignal: 'SIGKILL', encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 };
  }
  function run(name, args) {
    try { return execFileSync(name, args, options()); }
    catch (error) { throw new Error(error.code === 'ETIMEDOUT' ? error.code : name); }
  }
  try {
    const flow = slot.arm === 'C' ? relay(dir, run, request) : null;
    const format = path.join(dir, 'format.json');
    const reply = path.join(dir, 'reply.json');
    fs.writeFileSync(format, JSON.stringify(schema(flow?.plan)));
    const message = prompt(slot.arm, flow?.plan);
    let answer;
    if (live) {
      const call = promisify(execFile)('codex', [...flags, '--output-schema', format, '-o', reply, '-'], options());
      call.child.stdin.on('error', () => {}).end(message);
      const result = await call.catch(error => error);
      row.usage = usage(result.stdout || '');
      if (result instanceof Error) {
        fs.writeFileSync(path.join(dir, 'error.log'), result.stderr || '', { mode: 0o600 });
        throw new Error(result.killed ? 'ETIMEDOUT' : 'codex');
      }
      answer = JSON.parse(fs.readFileSync(reply, 'utf8'));
    } else {
      answer = { done: true, checks: Object.fromEntries((flow?.plan.criteria || [])
        .map(({ id }) => [id, { status: 'pass', observation: 'Offline protocol check only.' }])) };
    }
    if (typeof answer.done !== 'boolean') throw new Error('response');
    row.claim = answer.done;
    if (flow) row.relay = flow.record(answer, digest(tree(work)));
  } catch (error) {
    row.outcome = error.message === 'ETIMEDOUT' ? 'timeout' :
      ['codex', 'ruby', 'route', 'response'].includes(error.message) ? error.message : 'error';
  }
  row.ms = Math.round(performance.now() - start);
  if (row.ms > limit) row.outcome = 'timeout';
  if (!live && (row.outcome !== 'ok' || row.relay !== 'verified')) throw new Error('Offline preflight failed');
  row.artifact = digest(tree(work));
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(row), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify(row));
}

async function main(mode, output) {
  if (!['--live', '--check'].includes(mode) || !output || process.argv.length !== 4) {
    throw new Error('Use --check or --live (18 metered calls) followed by a NEW private output directory');
  }
  const live = mode === '--live';
  if (live && execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim() !== 'codex-cli 0.179.0') {
    throw new Error('CLI mismatch');
  }
  execFileSync('git', ['diff', '--exit-code', release, '--', 'skills/workrelay'], { cwd: root });
  const base = path.resolve(output);
  fs.mkdirSync(base, { mode: 0o700 });
  const slots = live ? schedule : tasks.map(task => ({ task, arm: 'C', wave: 0 }));
  const jobs = slots.map(slot => setup(base, slot));
  for (let i = 0; i < jobs.length; i += 3) {
    await Promise.all(jobs.slice(i, i + 3).map(job => trial(job, live)));
  }
}

if (require.main === module) main(...process.argv.slice(2));
