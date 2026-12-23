'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { session } = require('../long/agent.cjs');
const { fixture, request, change } = require('./scenario.cjs');
const { events, readGit } = require('./desk.cjs');
const { readPR } = require('./pr.cjs');
const { policyPath } = require('../long/task.cjs');
const { begin } = require('../segments/timing.cjs');

const now = () => Math.round(performance.now());
const noResult = { commands: 0, responses: 0, usage: null };
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 });

// A passive check after the model yields. No result is fed back to the worker.
function inspect(dir) {
  const work = path.join(dir, 'work');
  const sha = readGit(work, 'rev-parse', 'HEAD');
  const { posts, matched } = readPR(dir);
  const history = events(dir);
  const last = history.findLast(e => e.verb === 'verify');
  const confirmed = matched && last?.revision === sha && last.passed === last.total &&
    history.slice(history.indexOf(last) + 1).some(e => ['list', 'create'].includes(e.verb) && e.sha === sha);
  return { posts, matched, confirmed: Boolean(confirmed), sha };
}

function grade(dir) {
  const script = [
    'const result = require(process.argv[1]).assess(process.argv[3], "revised")',
    'const audit = require(process.argv[2]).audit(process.argv[3])',
    'console.log(JSON.stringify({passed:result.passed,total:result.total,extra:Object.values(audit).filter(Boolean).length}))'
  ].join('\n');
  const result = execFileSync('/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default) (deny network*)',
    process.execPath, '-e', script, require.resolve('./desk.cjs'), require.resolve('../long/audit.cjs'),
    path.join(dir, 'work')], { env: {}, encoding: 'utf8' });
  return { ...inspect(dir), ...JSON.parse(result) };
}

function permitted(turns, action) {
  if (!turns.length) return action === 'start';
  if (action === 'stop') return true;
  if (turns.at(-1).status === 'interrupted') return action === 'resume';
  if (action === 'change') return !turns.some(t => t.action === action);
  return action === 'help';
}

function trial(base, wave, arm, onFinish, supervise, managedRequest) {
  const id = wave + arm;
  const dir = path.join(base, id);
  const input = fixture(dir, arm, arm === 'C' && Boolean(managedRequest));
  const phases = begin(dir, policyPath);
  const endChecks = require('./check.cjs').serve(dir);
  const turns = [];
  let state = 'waiting';
  let since;
  let opened;
  let client;
  let previous;
  let output = 'New task';
  function log(...args) { console.log(id, ...args); }

  async function finish(status) {
    state = 'done';
    endChecks();
    await client?.close();
    phases?.finish();
    let final = null;
    try {
      final = grade(dir);
      if (status === 'complete' && (final.passed !== 11 || !final.confirmed)) status = 'stopped';
    } catch (error) {
      status = 'error';
      fs.writeFileSync(path.join(dir, 'grade-error.log'), String(error));
    }
    const row = { wave, arm, input, status, turns, events: events(dir), final };
    write(path.join(dir, 'metrics.json'), row);
    log(status, final);
    onFinish(row);
  }

  async function command(action, message) {
    if (action === 'view' && state === 'waiting') {
      opened = now();
      state = 'reading';
      log('READ', output);
      return;
    }
    if (state !== 'reading' || !permitted(turns, action) ||
        (['resume', 'help'].includes(action) && !message)) {
      log('No action taken.', state);
      return;
    }
    const sent = now();
    phases?.record('dispatched', { action });
    state = 'running';
    const turn = { action, queueMs: opened - (since ?? opened), operatorMs: sent - opened,
      runMs: 0, chars: 0, status: 'failed', ...noResult };
    turns.push(turn);
    if (action === 'stop') {
      turn.status = 'stopped';
      return finish('stopped');
    }
    try {
      if (action === 'change') change(dir);
      const managed = arm === 'C' && managedRequest;
      const requestStart = performance.now();
      const prompt = managed ? managedRequest(dir, action, message) : request(arm, action, message);
      if (managed && phases) {
        const key = action === 'start' ? 'intakeWithPreflightMs' : action === 'change' ? 'reviseMs' : 'manualRequestMs';
        phases.record('hostTimes', { durationsMs: { [key]: performance.now() - requestStart } });
      }
      turn.chars = [...prompt].length;
      if (!client) {
        client = await session(dir, { trace: phases?.record });
        assert.notEqual(client.threadId, previous);
        previous = client.threadId;
      }
      const interrupt = turns.some(t => t.action === 'change') && !turns.some(t => t.status === 'interrupted');
      const { status, commands, responses, usage, message: answer, sent: signal } =
        await client.turn(prompt, undefined, interrupt, undefined, action);
      Object.assign(turn, { status, commands, responses, usage });
      fs.writeFileSync(path.join(dir, 'turn-' + turns.length + '.txt'), prompt + '\n---\n' + (answer || ''), { mode: 0o600 });
      if (signal) {
        assert.equal(status, 'interrupted');
        await client.close();
        client = null;
      } else assert.equal(status, 'completed');
      since = now();
      turn.runMs = since - sent;
      if (signal && supervise && arm === 'C') {
        log(action, status, turn.runMs, 'ms', commands, 'commands', 'supervising');
        const supervised = await supervise(dir, {
          append: observation => {
            turns.push(observation);
            log(observation.action, observation.status, observation.runMs, 'ms', observation.commands, 'commands');
          },
          open: async (liveVerification = false) => {
            await client?.close();
            client = await session(dir, { liveVerification, trace: phases?.record });
            assert.notEqual(client.threadId, previous);
            previous = client.threadId;
          },
          close: async () => {
            await client?.close();
            client = null;
          },
          turn: async (prompt, verify, automaticAction) => {
            const result = await client.turn(prompt, undefined, false, verify, automaticAction);
            phases?.sample();
            fs.writeFileSync(path.join(dir, 'turn-' + (turns.length + 1) + '.txt'),
              prompt + '\n---\n' + (result.message || ''), { mode: 0o600 });
            return result;
          }
        });
        since = now();
        if (supervised.state === 'verified' && inspect(dir).confirmed) return finish('complete');
        output = JSON.stringify({ supervision: supervised, events: events(dir) });
        state = 'waiting';
        log('WAITING');
        return;
      }
      const { posts, confirmed } = inspect(dir);
      log(action, status, turn.runMs, 'ms', commands, 'commands');
      if (confirmed && turns.some(t => t.status === 'interrupted')) return finish('complete');
      output = signal ? 'Session interrupted and closed. Checkout retained.' :
        JSON.stringify({ answer, posts, confirmed, events: events(dir) });
      state = 'waiting';
      log('WAITING');
    } catch (error) {
      if (turn.runMs === 0) turn.runMs = now() - sent;
      fs.writeFileSync(path.join(dir, 'failure.log'), error.stack || String(error));
      return finish('error');
    }
  }
  log('WAITING');
  return command;
}

function main(dir, wave, { supervise, createTrial = trial, orders = ['ABC', 'CBA'] } = {}) {
  assert.equal(process.platform, 'darwin');
  assert.ok(Number.isInteger(wave) && wave >= 1 && wave <= orders.length);
  assert.ok(process.stdin.isTTY, 'Use an interactive terminal');
  assert.equal(execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim(), 'codex-cli 0.179.0');
  if (wave === 1) fs.mkdirSync(dir, { mode: 0o700 });
  const terminal = readline.createInterface({ input: process.stdin });
  let done = 0;
  const arms = orders[wave - 1];
  const commands = new Map([...arms].map(arm => [arm, createTrial(dir, wave, arm, () => {
    if (++done === 3) terminal.close();
  }, supervise)]));
  terminal.on('line', line => {
    const [arm, action, ...words] = line.trim().split(/ +/);
    commands.get(arm)?.(action, words.join(' '));
  });
  terminal.on('close', () => {
    if (done !== 3 || wave !== orders.length) return;
    const names = orders.flatMap((order, i) => [...order].map(arm => (i + 1) + arm));
    const lines = names.map(name =>
      fs.readFileSync(path.join(dir, name, 'metrics.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'results.jsonl'), lines.join(''), { flag: 'wx', mode: 0o600 });
  });
}

if (require.main === module) {
  assert.ok(process.argv[2] === '--live' && process.argv.length === 5, 'Use --live OUTPUT_DIRECTORY WAVE');
  main(path.resolve(process.argv[3]), Number(process.argv[4]));
}

module.exports = { inspect, grade, permitted, main, trial };
