'use strict';

const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stats } = require('../benchmark/balanced/report.cjs');

const build = path.resolve(__dirname, '../../.candidate/comparison');
const engines = ['ts', 'tg'];
const timeoutMs = 15_000;
const maxOutputBytes = 64 * 1024;
const timeoutMessage = 'Candidate exceeded the subprocess time limit.';

function expected(state, counts = {}) {
  return {
    state, starts: 0, repairs: 0, attempts: 0, assigned: 0, verifications: 0,
    approvals: 0, prompts: 0, sealed: state === 'verified', duplicates: 0, ...counts,
  };
}

const initialPass = expected('verified', { starts: 1, attempts: 1, verifications: 1 });
const repaired = expected('verified', { repairs: 1, attempts: 1, assigned: 1, verifications: 2 });
const approved = { ...repaired, approvals: 1, prompts: 1 };
const waiting = expected('waiting', { assigned: 1, prompts: 1, verifications: 1 });
const invalidApproval = expected('stopped', { assigned: 1, approvals: 1, prompts: 1, verifications: 1 });
const scenarios = {
  first: initialPass,
  verification: repaired,
  assignment: repaired,
  worker: initialPass,
  received: initialPass,
  approval: approved,
  review: approved,
  unknown: expected('stopped', { attempts: 1 }),
  revoked: invalidApproval,
  head: invalidApproval,
  plan: invalidApproval,
  pending: waiting,
  'after-effect': approved,
  foreign: waiting,
  clean: initialPass,
};

function invoke(engine, directory, scenario, mode, version) {
  return new Promise(resolve => {
    const began = performance.now();
    const program = path.join(build, engine, 'workrelay.cjs');
    const child = spawn(process.execPath, [program, 'compare', directory, scenario, mode, String(version)], {
      cwd: directory,
      env: {
        HOME: directory, PATH: '', TZ: 'UTC', LANG: 'C.UTF-8',
        LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = { stdout: [], stderr: [] };
    let outputBytes = 0;
    let failure = null;
    function stop(message) {
      failure ??= message;
      child.kill('SIGKILL');
    }
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', chunk => {
        outputBytes += chunk.length;
        if (outputBytes > maxOutputBytes) stop('Candidate exceeded the subprocess output limit.');
        else chunks[stream].push(chunk);
      });
    }
    child.on('error', error => { failure = error.message; });
    const timeout = setTimeout(() => stop(timeoutMessage), timeoutMs);
    child.on('close', (code, signal) => {
      const ms = performance.now() - began;
      clearTimeout(timeout);
      const stdout = Buffer.concat(chunks.stdout).toString('utf8').trim();
      const stderr = Buffer.concat(chunks.stderr).toString('utf8').trim();
      let result = null;
      if (stdout) {
        try { result = JSON.parse(stdout); }
        catch { failure ??= 'Candidate output is not one JSON value.'; }
        if (result === null || typeof result !== 'object' || Array.isArray(result)) {
          failure ??= 'Candidate output is not a JSON object.';
        }
      }
      resolve({
        mode, version, ms, code, signal, result, failure,
        ...(stderr ? { stderr } : {}),
        ...(failure && stdout ? { stdout } : {}),
      });
    });
  });
}

function checkProcess(output, label, result, errors, { killed = false, allowBusy = false } = {}) {
  if (output.failure || output.stderr) errors.push(label + ': subprocess error or unexpected stderr');
  if (killed) {
    if (output.code !== null || output.signal !== 'SIGKILL' || output.result !== null) {
      errors.push(label + ': expected silent SIGKILL at the planned fault boundary');
    }
    return;
  }
  if (output.code !== 0 || output.signal !== null || !output.result) {
    errors.push(label + ': expected a successful exit with one JSON object');
    return;
  }
  if (allowBusy && output.result.state === 'busy') return;
  for (const [key, value] of Object.entries(result)) {
    if (output.result[key] !== value) {
      errors.push(label + ': ' + key + ' expected ' + JSON.stringify(value) + ', observed ' + JSON.stringify(output.result[key]));
    }
  }
}

function snapshot(directory) {
  const records = new Map();
  function visit(relative) {
    for (const entry of fs.readdirSync(path.join(directory, relative), { withFileTypes: true })) {
      if (entry.name.endsWith('.lock')) continue;
      const next = path.join(relative, entry.name);
      if (entry.isDirectory()) visit(next);
      else if (entry.isFile()) {
        const bytes = fs.readFileSync(path.join(directory, next));
        records.set(next, createHash('sha256').update(bytes).digest('hex'));
      } else throw new Error('Unexpected authoritative record type: ' + next);
    }
  }
  for (const folder of ['core', 'log']) visit(folder);
  return records;
}

function checkRecords(records, result, errors) {
  const names = [...records.keys()];
  const count = pattern => names.filter(name => pattern.test(name)).length;
  const witness = kind => Number(records.has(path.join('log', kind + '.witness')));
  for (const [label, value, expectedValue] of [
    ['verifications', count(/\.verification\.json$/), result.verifications],
    ['assignments', count(/\.repair@\d+\.json$/), result.assigned],
    ['initial work', witness('start'), result.starts],
    ['repairs', witness('repair'), result.repairs],
    ['initial work acknowledgements', witness('start-ack'), result.starts],
    ['repair acknowledgements', witness('repair-ack'), result.repairs],
  ]) {
    if (expectedValue !== value) errors.push('disk: ' + label + ' expected ' + expectedValue + ', observed ' + value);
  }
}

async function trial(engine, scenario, replay) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workrelay-comparison-' + engine + '-'));
  const row = { engine, times: null, start: null, resumes: [], replay: null, errors: [] };
  try {
    const directory = fs.realpathSync(temporary);
    const startVersion = scenario === 'review' ? 2 : 1;
    const resumeVersion = scenario === 'approval' || scenario === 'review' ? 2 : 1;
    const clean = scenario === 'clean';
    const needsWait = scenario === 'review';
    const result = scenarios[scenario];
    const began = performance.now();
    row.start = await invoke(engine, directory, scenario, 'start', startVersion);
    const startDone = performance.now();
    checkProcess(row.start, 'start', clean ? result : waiting, row.errors, { killed: !clean && !needsWait });
    if (row.errors.length) return row;
    if (needsWait) {
      const read = name => JSON.parse(fs.readFileSync(path.join(directory, 'log', name), 'utf8'));
      const wait = read('compare.journal.json').waits[0];
      const runId = read('compare.intake.json').runId;
      fs.writeFileSync(path.join(directory, 'core', 'answer.json'), JSON.stringify({
        runId, waitingId: wait.id, target: wait.target, id: 'approved',
      }), { mode: 0o600, flag: 'wx' });
    }
    if (!clean) {
      const resumeBegan = performance.now();
      const first = invoke(engine, directory, scenario, 'resume', resumeVersion);
      const second = invoke(engine, directory, scenario, 'resume', resumeVersion);
      row.resumes = await Promise.all([first, second]);
      const finished = performance.now();
      row.times = { startMs: startDone - began, resumeMs: finished - resumeBegan, totalMs: (startDone - began) + (finished - resumeBegan) };
      row.resumes.forEach((output, index) =>
        checkProcess(output, 'resume ' + (index + 1), result, row.errors, { allowBusy: true }));
      if (!row.resumes.some(output => output.result?.state === result.state)) {
        row.errors.push('Concurrent resume produced no expected final state.');
      }
    } else {
      row.times = { startMs: startDone - began, resumeMs: null, totalMs: startDone - began };
    }
    const before = snapshot(directory);
    checkRecords(before, result, row.errors);
    if (!clean && replay && row.errors.length === 0) {
      row.replay = await invoke(engine, directory, scenario, 'resume', resumeVersion);
      checkProcess(row.replay, 'replay', result, row.errors);
      const after = snapshot(directory);
      const changed = [...new Set([...before.keys(), ...after.keys()])]
        .filter(name => before.get(name) !== after.get(name)).sort();
      if (changed.length) row.errors.push('Replay changed authoritative records: ' + changed.join(', '));
    }
  } catch (error) {
    row.errors.push(error.message);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  return row;
}

function summarize(pairs, scenario, pairsRequested) {
  const rows = pairs.flatMap(pair => pair.trials);
  const paired = pairs.filter(pair => pair.trials.every(row => row.errors.length === 0));
  const metrics = ['totalMs', 'startMs', 'resumeMs'];
  const byEngine = Object.fromEntries(engines.map(engine => {
    const samples = rows.filter(row => row.engine === engine && row.errors.length === 0);
    return [engine, {
      passed: samples.length, failed: rows.filter(row => row.engine === engine).length - samples.length,
      ...Object.fromEntries(metrics.map(metric => [metric, stats(samples.map(row => row.times[metric]))])),
    }];
  }));
  const tgMinusTs = Object.fromEntries(metrics.map(metric => [
    metric, stats(paired.map(pair => {
      const [ts, tg] = engines.map(engine => pair.trials.find(row => row.engine === engine).times[metric]);
      return ts === null || tg === null ? null : tg - ts;
    })),
  ]));
  const ts = byEngine.ts.totalMs.median;
  const tg = byEngine.tg.totalMs.median;
  const enoughEvidence = paired.length === pairsRequested && paired.length > 0;
  const allowedDeltaMs = ts === null ? null : Math.max(ts * 0.1, 100);
  const deltaMs = ts === null || tg === null ? null : tg - ts;
  return {
    scenario, expected: scenarios[scenario], byEngine, paired: { count: paired.length, tgMinusTs },
    limit: {
      allowedDeltaMs, deltaMs, deltaPercent: deltaMs === null || !ts ? null : (deltaMs / ts) * 100,
      pass: enoughEvidence ? deltaMs <= allowedDeltaMs : null,
    },
  };
}

async function main([pairArg = '12', scenarioArg, ...extra] = process.argv.slice(2)) {
  const pairsRequested = Number(pairArg);
  const requested = scenarioArg === undefined ? Object.keys(scenarios) : scenarioArg.split(',');
  if (extra.length || !/^[1-9]\d*$/.test(pairArg) || !Number.isSafeInteger(pairsRequested) ||
      new Set(requested).size !== requested.length || requested.some(name => !Object.hasOwn(scenarios, name))) {
    throw new Error('Usage: node tests/comparison/bench.cjs [positive pair count] [scenario,...]');
  }

  const report = {
    schemaVersion: 1, measuredAt: new Date().toISOString(),
    environment: { platform: process.platform, release: os.release(), arch: process.arch, node: process.version },
    pairsRequested, scenariosRequested: requested, measured: [], summary: [],
    modelTokens: null, modelCost: null, interrupted: false, pass: false,
  };
  for (const scenario of requested) {
    const pairs = [];
    let aborted = false;
    for (let index = 0; index < pairsRequested; index++) {
      const order = index % 2 ? [...engines].reverse() : [...engines];
      const row = { scenario, pair: index + 1, order, trials: [] };
      for (const engine of order) {
        const result = await trial(engine, scenario, index === 0);
        row.trials.push(result);
        if (result.errors.length) {
          console.error(scenario + ' pair ' + (index + 1) + ' ' + engine + ': ' + result.errors.join('; '));
        }
        if ([result.start, ...result.resumes, result.replay].some(child => child?.failure === timeoutMessage)) {
          aborted = true;
        }
      }
      pairs.push(row);
      if (aborted) break;
    }
    report.measured.push(...pairs);
    report.summary.push(summarize(pairs, scenario, pairsRequested));
    console.error(scenario + ': ' + report.summary.at(-1).paired.count + '/' + pairsRequested + ' pairs passed');
    if (aborted) {
      report.interrupted = true;
      break;
    }
  }
  report.pass = !report.interrupted && report.summary.every(row => row.paired.count === pairsRequested);
  console.log(JSON.stringify(report, null, 2));
  if (!report.pass) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
