'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { dirname, join } = require('node:path');
const { fixture, goodReport, ids, evidence } = require('./integration-fixture.cjs');

const providers = ['codex', 'claude'];
const scenarios = {
  clean: ['work', 'verify'],
  'turn-saved': ['work', 'verify'],
  'turn-confirmed': ['work', 'verify'],
  recover: ['work', 'recover', 'verify', 'repair', 'verify'],
  'bad-validator': ['verify'],
};
const ms = duration => Math.round(duration * 1000) / 1000;

function status(result, badValidator) {
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.code, Number(badValidator), result.stderr);
  const { state, reason } = JSON.parse(result.stdout);
  assert.equal(state, badValidator ? 'needs_input' : 'verified');
  assert.equal(reason, badValidator ? 'validation_failed' : 'verified');
  return { state, reason };
}

async function invoke(f, args) {
  const started = performance.now();
  const { child, done } = f.fork(args);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, 20000);
  try {
    const result = await done;
    const elapsed = ms(performance.now() - started);
    assert.ok(!timedOut, 'Supervisor timed out');
    return [result, elapsed];
  } finally {
    clearTimeout(timer);
  }
}

function assertCrash(f, root, scenario, result) {
  assert.equal(result.code, null, result.stderr);
  assert.equal(result.signal, 'SIGKILL', result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  const actions = f.record('journal.json').actions;
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, 'start');
  const { attempt } = actions[0];
  assert.deepEqual(f.record('turn-' + attempt.id + '.json'), {
    attempt: attempt.id, result: 'completed', revision: f.head,
  });
  assert.equal(Boolean(attempt.result), scenario === 'turn-confirmed');
  if (attempt.result) assert.equal(attempt.result.status, 'success');
  const records = fs.readdirSync(join(root, 'records'));
  assert.equal(records.filter(file => file.includes('.turn-')).length, 1);
  assert.deepEqual(f.observe().map(row => row.stage), ['work']);
  assert.deepEqual(f.verifications(), []);
}

function observe(f, provider, scenario) {
  const trace = f.observe();
  const stages = trace.map(row => row.stage);
  assert.deepEqual(stages, scenarios[scenario]);
  const work = trace.filter(row => row.stage !== 'verify');
  assert.ok(work.every(row => row.provider === provider));
  assert.equal(new Set(work.map(row => row.session)).size, work.length);
  const verifications = f.verifications();
  const checks = trace.filter(row => row.stage === 'verify').map(({ ids: criteria, run, revision, planSha256 }, index) => {
    assert.deepEqual(criteria, ids);
    const found = verifications.find(row => row.run === run);
    if (scenario === 'bad-validator') {
      assert.equal(found, undefined);
      return { ids: criteria, results: null };
    }
    assert.ok(found);
    assert.equal(found.revision, revision);
    assert.equal(found.planSha256, planSha256);
    const failed = scenario === 'recover' && index === 0;
    const results = ['pass', failed ? 'fail' : 'pass', 'pass'];
    assert.equal(found.state, failed ? 'blocked' : 'completed');
    assert.deepEqual(found.checks.map(row => row.id), ids);
    assert.deepEqual(found.checks.map(row => row.status), results);
    return { ids: criteria, results };
  });
  assert.equal(verifications.length, scenario === 'bad-validator' ? 0 : checks.length);
  assert.equal(new Set(verifications.map(row => row.run)).size, verifications.length);
  if (scenario === 'recover') {
    assert.equal(f.record('repair@1.json').failures[0].evidence, evidence);
    assert.equal(verifications.find(row => row.state === 'completed').revision, f.head);
  }
  assert.equal(f.git('rev-parse', 'HEAD').trim(), f.head);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(fs.readFileSync(join(f.workspace, 'report.md'), 'utf8'), goodReport);
  return { providerCalls: work.length, validationCalls: checks.length, stages, checks };
}

async function trial(provider, scenario, pair, order, variant, resumeVariant = variant) {
  const cleanup = [];
  try {
    const crashed = scenario.startsWith('turn-');
    const bad = scenario === 'bad-validator';
    const extra = bad ? ['--verify-first'] : [];
    const bundle = variant === resumeVariant ? variant : variant + '-to-' + resumeVariant;
    const f = fixture({ after: callback => cleanup.push(callback) }, crashed ? 'clean' : scenario,
      join(__dirname, bundle + '.cjs'));
    const root = dirname(f.workspace);
    if (crashed) fs.writeFileSync(join(root, '.workrelay-dispatch-bench'), scenario, { mode: 0o600 });
    const [first, startMs] = await invoke(f, f.argv('run', provider, extra));
    let initialState, final, resumeMs = 0, completedReentries = 0;
    if (crashed) {
      assertCrash(f, root, scenario, first);
      initialState = 'killed';
      const [resumed, elapsed] = await invoke(f, f.argv('resume', provider));
      resumeMs = elapsed;
      final = status(resumed, false);
      const marker = /^workrelay-dispatch-bench-reentry=(\d+)\n$/.exec(resumed.stderr);
      assert.ok(marker, resumed.stderr);
      completedReentries = Number(marker[1]);
      assert.equal(completedReentries, Number(resumeVariant === 'before'));
    } else {
      final = status(first, bad);
      initialState = final.state;
      if (bad) {
        const previous = f.observe();
        const [resumed, elapsed] = await invoke(f, f.argv('resume', provider, extra));
        resumeMs = elapsed;
        assert.deepEqual(status(resumed, true), final);
        assert.equal(resumed.stderr, '');
        assert.deepEqual(f.observe(), previous);
      } else {
        assert.equal(first.stderr, '');
      }
    }
    return {
      platform: process.platform, arch: process.arch, node: process.version,
      provider, scenario, pair, order, variant,
      startMs, resumeMs, totalMs: ms(startMs + resumeMs), completedReentries,
      ...observe(f, provider, scenario), initialState, finalState: final.state, reason: final.reason,
    };
  } finally {
    for (const dispose of cleanup.reverse()) await dispose();
  }
}

async function main() {
  if (process.argv[2] === 'cross') {
    for (const provider of providers) {
      for (const scenario of ['turn-saved', 'turn-confirmed']) {
        for (const [start, resume] of [['before', 'after'], ['after', 'before']]) {
          await trial(provider, scenario, 1, 1, start, resume);
          console.log(provider, scenario, start + ' → ' + resume, 'passed');
        }
      }
    }
    return;
  }
  const pairs = process.argv[2] === undefined ? 12 : Number(process.argv[2]);
  assert.ok(Number.isInteger(pairs) && pairs >= 1 && pairs <= 12, 'Usage: node bench.cjs [1-12|cross]');
  for (let pair = 1; pair <= pairs; pair++) {
    for (const [providerIndex, provider] of providers.entries()) {
      for (const [index, scenario] of Object.keys(scenarios).entries()) {
        const variants = (pair + index + providerIndex) % 2 ? ['before', 'after'] : ['after', 'before'];
        for (const [position, variant] of variants.entries()) {
          process.stdout.write(JSON.stringify(await trial(provider, scenario, pair, position + 1, variant)) + '\n');
        }
      }
    }
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
