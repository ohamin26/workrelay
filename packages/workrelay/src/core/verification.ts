import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  hashPrivate, INPUT_LIMIT, InvalidInput, json, now, object, pretty, privateText,
  readPrivate, readRegular, savePrivate, sha256, SKILL_VERSION, slug, withTask,
} from '../storage/files.js';
import type { Fields } from '../storage/files.js';
import { intakeSnapshot } from './intake.js';
import type { Criterion, Intake } from './intake.js';
import { currentPlan, freezePlan, proposeChange, revisePlan } from './plan.js';
import { validated } from './route.js';
import type { Binding } from './route.js';
import { readRun, RECORDED_RUN_LIMIT, REVISION, SHA256, STATES, taskRunIds } from './runs.js';
import type { VerificationRun } from './runs.js';

const STATUSES = ['pass', 'fail', 'unverified'] as const;
const SOURCES = ['command', 'browser', 'git', 'human', 'agent', 'runner'];
const OBSERVATION_KEYS = ['id', 'status', 'reason', 'evidence', 'source', 'evidenceRun'];
const RUNNER_KEYS = ['schemaVersion', 'task', 'intakeSha256', 'planSha256', 'criterion', 'run',
  'revision', 'command', 'exitCode', 'logSha256'];
const RESULT_KEYS = ['planSha256', 'revision', 'state', 'nextAction', 'checks'];

type Status = (typeof STATUSES)[number];
type Observation = Fields & { status: Status };
type Check = Criterion & Observation;

function runnerReceiptSha(
  intake: Intake,
  planSha: string,
  revision: string,
  criterion: Criterion,
  observation: Observation,
): string {
  const run = slug(observation.evidenceRun, 'Runner evidence run');
  const stem = join(intake.records, `${intake.task}.${run}.${criterion.id}.runner`);
  const raw = readPrivate(stem + '.json', 'Runner evidence receipt');
  const receipt = object(json(raw, 'Runner evidence receipt'), RUNNER_KEYS, 'Runner evidence receipt');
  if (receipt.schemaVersion !== 1 || receipt.task !== intake.task || receipt.intakeSha256 !== intake.sha256 ||
      receipt.planSha256 !== planSha || receipt.criterion !== criterion.id || receipt.run !== run ||
      receipt.revision !== revision || receipt.command !== criterion.runnerCommand) {
    throw new InvalidInput('Runner evidence does not match this task, plan, criterion, command or revision.');
  }
  const exitCode = receipt.exitCode;
  if (typeof exitCode !== 'number' || !Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255 ||
      observation.status !== (exitCode === 0 ? 'pass' : 'fail')) {
    throw new InvalidInput('Runner evidence exit status does not match the check result.');
  }
  const digest = receipt.logSha256;
  if (typeof digest !== 'string' || digest.length !== 64 || !SHA256.test(digest)) {
    throw new InvalidInput('Runner evidence log digest is invalid.');
  }
  if (digest !== hashPrivate(stem + '.log', 'Runner evidence log')) {
    throw new InvalidInput('Runner evidence log differs from the receipt.');
  }
  return sha256(raw);
}

export function checkedOutcomes(
  intake: Intake,
  planSha: string,
  revision: string,
  criteria: Criterion[],
  values: unknown,
): Check[] {
  if (!Array.isArray(values)) throw new InvalidInput('Checks must be an array covering every criterion.');
  const known = new Map(criteria.map(criterion => [criterion.id, criterion]));
  const observed = new Map<string, Observation>();
  for (const input of values as unknown[]) {
    const status = input && typeof input === 'object' && !Array.isArray(input) && 'status' in input
      ? STATUSES.find(candidate => candidate === input.status) : undefined;
    if (!status) throw new InvalidInput('Each check needs a valid observation status.');
    const detail = status === 'unverified' ? 'reason' : 'evidence';
    let item = object(input, ['id', 'status', detail], 'Observation', ['source', 'evidenceRun']) as Observation;
    const id = item.id;
    const criterion = typeof id === 'string' ? known.get(id) : undefined;
    if (typeof id !== 'string' || !criterion || observed.has(id)) {
      throw new InvalidInput('Observation ids must match frozen criteria without duplicates.');
    }

    privateText(item[detail], 'Observation evidence or reason');
    const source = item.source;
    if (Object.hasOwn(item, 'source') && !SOURCES.some(candidate => candidate === source)) {
      throw new InvalidInput('Observation source is invalid.');
    }
    const runnerCommand = Object.hasOwn(criterion, 'runnerCommand');
    if (source === 'runner') {
      if (!runnerCommand || status === 'unverified') {
        throw new InvalidInput('Runner evidence requires a frozen runner command and an observed result.');
      }
      item = { ...item, runnerReceiptSha256: runnerReceiptSha(intake, planSha, revision, criterion, item) };
    } else if (Object.hasOwn(item, 'evidenceRun')) {
      throw new InvalidInput('Only a runner observation can reference a runner evidence run.');
    } else if (runnerCommand && status === 'pass') {
      throw new InvalidInput('A check with a frozen runner command can pass only with matching runner evidence.');
    }
    observed.set(id, item);
  }
  if (observed.size !== known.size) throw new InvalidInput('Checks must be an array covering every criterion.');
  return criteria.map(criterion => ({ ...criterion, ...observed.get(criterion.id)! }));
}

const requiredDidNotPass = (checks: Check[]): boolean =>
  checks.some(check => check.required && check.status !== 'pass');

export function validateRunChecks(intake: Intake, result: VerificationRun, criteria: Criterion[]): void {
  const inputChecks = result.checks.map(row =>
    Object.fromEntries(OBSERVATION_KEYS.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]])));
  const checks = checkedOutcomes(intake, result.planSha256, result.revision, criteria, inputChecks);
  if (!isDeepStrictEqual(checks, result.checks)) {
    throw new InvalidInput('Verification run does not match the original criteria.');
  }
  if (result.state === 'completed' && requiredDidNotPass(checks)) {
    throw new InvalidInput('Completed verification run does not match the original criteria or a required check did not pass.');
  }
}

export function completedRun(intake: Intake, run: string): [VerificationRun, Binding] {
  const plan = currentPlan(intake);
  const result = readRun(intake, run);
  if (result.planSha256 !== plan.planSha256) {
    throw new InvalidInput('Verification run does not match the intake and frozen plan.');
  }
  if (result.state !== 'completed') {
    throw new InvalidInput('Choose a completed verification run for the exact revision.');
  }
  const [execution, executionSha] = validated(intake);
  if (result.executionSha256 !== executionSha) {
    throw new InvalidInput('The completed verification run does not pin the selected execution binding. Re-verify in a new run.');
  }
  validateRunChecks(intake, result, plan.criteria);
  return [result, execution];
}

// Call with the task lock held so selection, append count and the record
// creation cannot interleave with any competing WorkRelay writer.
export function recordRun(intake: Intake, options: Record<string, string>) {
  const run = slug(options['--run'], 'Run id');
  const raw = readRegular(options['--results']!, INPUT_LIMIT, 'Results');
  return recordObservations(intake, run, json(raw, 'Results'));
}

// Direct and supervised observations must pass exactly the same gate.
export function recordObservations(intake: Intake, run: string, value: unknown, beforeWrite?: (digest: string) => void) {
  slug(run, 'Run id');
  const plan = currentPlan(intake);
  const result = object(value, RESULT_KEYS, 'Results');
  if (result.planSha256 !== plan.planSha256) {
    throw new InvalidInput('Results do not match the frozen verification plan digest.');
  }
  const revision = result.revision;
  if (typeof revision !== 'string' || (revision.length !== 40 && revision.length !== 64) || !REVISION.test(revision)) {
    throw new InvalidInput('Results must identify a 40- or 64-character lowercase hex revision.');
  }
  const state = STATES.find(candidate => candidate === result.state);
  if (!state) throw new InvalidInput('Unknown verification state.');
  privateText(result.nextAction, 'Next action', state === 'completed');
  const checks = checkedOutcomes(intake, plan.planSha256, revision, plan.criteria, result.checks);
  if (state === 'completed' && requiredDidNotPass(checks)) {
    throw new InvalidInput('Verification cannot be completed while a required check failed or is unverified.');
  }

  // Keep the actual observation time even when the wall clock runs backward.
  const privateRecord: Fields = {
    ...result, schemaVersion: 1, task: intake.task, run,
    intakeSha256: intake.sha256, intakeSkillVersion: intake.skillVersion,
    verifierSkillVersion: SKILL_VERSION, observedAt: now(), priorRunCount: taskRunIds(intake).length, checks,
  };
  if (state === 'completed' || state === 'blocked') {
    try {
      privateRecord.executionSha256 = validated(intake)[1];
    } catch (error) {
      if (!(error instanceof InvalidInput) || state === 'completed') throw error;
      // An unbound failure supersedes an older pass, but cannot assign repair
      // to a subsequently selected owner.
    }
  }
  const content = pretty(privateRecord);
  if (Buffer.byteLength(content) > RECORDED_RUN_LIMIT) throw new InvalidInput('Verification record is too large.');
  beforeWrite?.(sha256(content));
  savePrivate(intake.records, `${intake.task}.${run}.verification.json`, content);
  const counts = {
    behavior: { pass: 0, fail: 0, unverified: 0 },
    scope: { pass: 0, fail: 0, unverified: 0 },
  };
  for (const check of checks) counts[check.kind][check.status]++;
  return { state, counts };
}

const USAGE = `Usage: node workrelay.cjs verify plan   --intake RECEIPT.json --criteria CRITERIA.json
       node workrelay.cjs verify current --intake RECEIPT.json
       node workrelay.cjs verify propose --intake RECEIPT.json --change CHANGE.json
       node workrelay.cjs verify revise  --intake RECEIPT.json --change CHANGE.json
                             --approve-change PROPOSAL_SHA256 --approval-ref DECISION_ID
       node workrelay.cjs verify record --intake RECEIPT.json --run RUN --results RESULTS.json

Freeze criteria or preview a change to the current plan. Only revise after
explicit user approval of that proposal. Keep plans and proposals private.
Save private local observations without executing checks or accessing remotes.
Plan output is private. Record output contains only state and result counts.
`;

function parseOptions(args: string[]): [string, Record<string, string>] {
  const [command, ...flags] = args;
  let required: string[];
  switch (command) {
    case 'plan': required = ['--intake', '--criteria']; break;
    case 'current': required = ['--intake']; break;
    case 'propose': required = ['--intake', '--change']; break;
    case 'revise': required = ['--intake', '--change', '--approve-change', '--approval-ref']; break;
    case 'record': required = ['--intake', '--run', '--results']; break;
    default: throw new InvalidInput('Unknown verification command. Use --help for usage.');
  }
  const options: Record<string, string> = {};
  for (let index = 0; index < flags.length; index += 2) {
    const flag = flags[index]!;
    const value = flags[index + 1];
    if (!required.includes(flag) || Object.hasOwn(options, flag) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid or repeated option. Use --help for usage.');
    }
    options[flag] = value;
  }
  if (Object.keys(options).length !== required.length) {
    throw new InvalidInput('A required option is missing. Use --help for usage.');
  }
  return [command, options];
}

export async function verify(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return USAGE;
  const [command, options] = parseOptions(args);
  const intake = intakeSnapshot(options['--intake']!);
  switch (command) {
    case 'plan': return pretty(freezePlan(intake, readRegular(options['--criteria']!, INPUT_LIMIT, 'Criteria')));
    case 'current': return pretty(currentPlan(intake));
    case 'propose': return pretty(proposeChange(intake, options['--change']!));
    case 'revise': return pretty(await withTask(intake, () => revisePlan(intake, options)));
    case 'record': return pretty(await withTask(intake, () => recordRun(intake, options)));
    default: throw new InvalidInput('Unknown verification command. Use --help for usage.');
  }
}
