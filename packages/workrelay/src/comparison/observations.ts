import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkpointPath, current, readCheckpoint, saveCheckpoint } from '../core/checkpoint.js';
import type { Intake } from '../core/intake.js';
import { currentPlan } from '../core/plan.js';
import { validated } from '../core/route.js';
import { ensureLatest, readRun, taskRunIds, type VerificationRun } from '../core/runs.js';
import { recordRun, validateRunChecks } from '../core/verification.js';
import { INPUT_LIMIT, InvalidInput, json, line, object, present, slug, type Fields } from '../storage/files.js';

const FAILED_AT = '2026-01-01T00:00:00Z';
const PASSED_AT = '2026-01-01T00:00:01Z';
const FAIL_EVIDENCE = 'The fixture report does not include observations.';
const PASS_EVIDENCE = 'The independent fixture check passed.';
const REPAIR_ACTION = 'Correct the missing report observations.';

// This independent command evaluates a fixed pre-repair or post-repair report.
// It accepts criterion identifiers and reads no worktree or provider state.
const validator = `
  'use strict';
  const { readFileSync } = require('node:fs');
  const reports = Object.freeze({ before: 'A draft report.', after: 'A report with observations.' });
  const { ids, variant } = JSON.parse(readFileSync(0, 'utf8'));
  if (!Object.hasOwn(reports, variant)) throw new Error('Invalid fixture variant');
  const report = reports[variant];
  const checks = ids.map(id => {
    const failed = id === 'profile-1' && !report.includes('observations');
    return {
      id, status: failed ? 'fail' : 'pass', source: 'command',
      evidence: failed ? ${JSON.stringify(FAIL_EVIDENCE)} : ${JSON.stringify(PASS_EVIDENCE)},
    };
  });
  const blocked = checks.some(check => check.status === 'fail');
  process.stdout.write(JSON.stringify({
    state: blocked ? 'blocked' : 'completed',
    nextAction: blocked ? ${JSON.stringify(REPAIR_ACTION)} : '',
    checks,
  }));
`;

function exerciseValidator(ids: string[], fail: boolean): Fields {
  const child = spawnSync(process.execPath, ['-e', validator], {
    input: line({ ids, variant: fail ? 'before' : 'after' }),
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: INPUT_LIMIT,
    env: {},
  });
  if (child.error || child.status !== 0 || child.signal || child.stderr) {
    throw new InvalidInput('The independent comparison fixture did not produce an observation.');
  }
  return object(json(child.stdout, 'Comparison fixture output'), ['state', 'nextAction', 'checks'],
    'Comparison fixture output');
}

function requireFixtureRun(intake: Intake, run: VerificationRun, revision: string, fail: boolean): void {
  const plan = currentPlan(intake);
  if (run.planSha256 !== plan.planSha256 || run.revision !== revision ||
      run.executionSha256 !== validated(intake)[1] ||
      run.observedAt !== (fail ? FAILED_AT : PASSED_AT) || run.state !== (fail ? 'blocked' : 'completed') ||
      run.nextAction !== (fail ? REPAIR_ACTION : '')) {
    throw new InvalidInput('Saved comparison verification disagrees with the current attempt.');
  }
  validateRunChecks(intake, run, plan.criteria);
  if (run.checks.some(row => {
    const failed = fail && row.id === 'profile-1';
    return row.source !== 'command' || row.status !== (failed ? 'fail' : 'pass') ||
      row.evidence !== (failed ? FAIL_EVIDENCE : PASS_EVIDENCE);
  })) {
    throw new InvalidInput('Saved comparison verification disagrees with the independent fixture.');
  }
}

function withFixtureTimestamp(at: string, action: () => void): void {
  const SystemDate = globalThis.Date;
  const stamp = SystemDate.parse(at);
  // This synchronous call runs only inside the comparison executable.
  const FixtureDate = new Proxy(SystemDate, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length === 0 ? [stamp] : args, newTarget);
    },
  });
  try {
    globalThis.Date = FixtureDate;
    action();
  } finally {
    globalThis.Date = SystemDate;
  }
}

// The two candidates call this under the same WorkRelay task lock.
export function observe(intake: Intake, runId: string, revision: string, fail: boolean): void {
  slug(runId, 'Comparison verification ID');
  const path = join(intake.records, `${intake.task}.${runId}.verification.json`);
  if (present(path)) {
    const saved = readRun(intake, runId);
    ensureLatest(intake, saved);
    requireFixtureRun(intake, saved, revision, fail);
    return;
  }

  const plan = currentPlan(intake);
  if (!plan.criteria.some(check => check.id === 'profile-1' && check.kind === 'behavior' && check.required) ||
      !plan.criteria.some(check => check.kind === 'scope' && check.required)) {
    throw new InvalidInput('The comparison plan needs its required behavior and scope checks.');
  }
  const previous = taskRunIds(intake);
  if (previous.length > 0) {
    if (fail || previous.length !== 1) throw new InvalidInput('Unexpected comparison verification sequence.');
    const first = readRun(intake, previous[0]!);
    ensureLatest(intake, first);
    requireFixtureRun(intake, first, first.revision, true);
  }
  // Verify the sealed route up front, including when Core could record an
  // unbound failure. A comparison run cannot repair through an unbound route.
  validated(intake);
  const output = exerciseValidator(plan.criteria.map(check => check.id), fail);
  if (output.state !== (fail ? 'blocked' : 'completed')) {
    throw new InvalidInput('The independent fixture returned the wrong verification state.');
  }
  const results = { planSha256: plan.planSha256, revision, ...output };
  const folder = mkdtempSync(join(tmpdir(), 'workrelay-comparison-verification-'));
  try {
    const file = join(folder, 'results.json');
    writeFileSync(file, line(results), { mode: 0o600, flag: 'wx' });
    withFixtureTimestamp(fail ? FAILED_AT : PASSED_AT, () => {
      recordRun(intake, { '--run': runId, '--results': file });
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const saved = readRun(intake, runId);
  ensureLatest(intake, saved);
  requireFixtureRun(intake, saved, revision, fail);
}

export function restoreSummary(intake: Intake, runId: string): void {
  const run = readRun(intake, runId);
  ensureLatest(intake, run);
  const failed = run.state === 'blocked';
  requireFixtureRun(intake, run, run.revision, failed);

  const path = checkpointPath(intake);
  let previousNotes: Fields = {};
  if (present(path)) {
    const previous = readCheckpoint(intake, path);
    previousNotes = previous.notes as Fields;
    const updated = current(intake, { ...previousNotes, lastRun: runId });
    if (previousNotes.lastRun === runId) {
      if (!isDeepStrictEqual(previous, updated)) {
        throw new InvalidInput('The comparison summary does not match the current verification.');
      }
      return;
    }
    if (failed || previous.planSha256 !== updated.planSha256 || previous.executionSha256 !== updated.executionSha256 ||
        typeof previousNotes.lastRun !== 'string') {
      throw new InvalidInput('The comparison summary cannot be safely replaced.');
    }
    const first = readRun(intake, previousNotes.lastRun);
    requireFixtureRun(intake, first, first.revision, true);
  }

  saveCheckpoint(intake, path, line({
    task: intake.task, decisions: [], failures: [], remaining: [], additionalRequirements: [],
    ...previousNotes,
    lastRun: runId,
    lastCheck: failed ? FAIL_EVIDENCE : PASS_EVIDENCE,
    nextAction: failed ? REPAIR_ACTION : 'Check local handoff eligibility.',
  }));
}
