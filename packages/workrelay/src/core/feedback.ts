import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  InvalidInput, json, line, present, pretty, readPrivate, savePrivate, slug, withTask, type Fields,
} from '../storage/files.js';
import { resolveDestination } from './destination.js';
import { localPrerequisites } from './eligibility.js';
import { intakeSnapshot, type Intake } from './intake.js';
import { currentPlan } from './plan.js';
import { validated, type Binding } from './route.js';
import { ensureLatest, feedbackStopFilename, readRun, RECORDED_RUN_LIMIT, REVISION, type VerificationRun } from './runs.js';
import { validateRunChecks } from './verification.js';

const limit = 2;
const flags = ['--intake', '--run', '--revision', '--access'];
const usage = `Usage: node workrelay.cjs feedback --intake RECEIPT.json --run RUN --revision CANDIDATE_SHA
                                  --access allowed|denied|needs_input

Decide the next local step for the latest run. Supply the actual revision
and the caller's independent assessment of repair permission and scope.
Only "repair" allocates a private TASK.repair@N.json (two per task).
"handoff_ready" is local eligibility, with publication authority checked separately.
`;
const stops = {
  permission_denied: 'Obtain the missing permission before a fresh verification.',
  needs_input: 'Ask the user for the missing decision, then verify in a new run.',
  incomplete: 'Finish or resume the missing checks and record a fresh full run.',
  repeated_failure: 'Stop automatic edits. Review the repeated failures with the user before a manual correction.',
  budget_exhausted: 'No automatic repairs remain. Report both attempts and request manual intervention.',
  handoff_blocked: 'Do not publish. Inspect the local handoff prerequisites with the status command.',
};
const recheck = 'Observe every active criterion at the candidate revision and record a new run.';

type StopReason = keyof typeof stops;
type Response = { action: 'stop' | 'reverify' | 'handoff_ready'; reason: string; nextAction: string };
type Feedback = Response | {
  action: 'repair';
  reason: 'required_failure';
  nextAction: string;
  attempt: number;
  remaining: number;
};

function optionsFor(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]!;
    const value = args[index + 1];
    if (!flags.includes(key) || Object.hasOwn(options, key) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid or repeated feedback option. Use --help for usage.');
    }
    options[key] = value;
  }
  const revision = options['--revision'];
  const access = options['--access'];
  if (Object.keys(options).length !== flags.length || revision === undefined || !REVISION.test(revision) ||
      (access !== 'allowed' && access !== 'denied' && access !== 'needs_input')) {
    throw new InvalidInput('Supply the intake, run, candidate revision and repair access. Use --help for usage.');
  }
  return options;
}

function decision(action: Response['action'], reason: string, nextAction: string): Response {
  return { action, reason, nextAction };
}

function identity(result: VerificationRun) {
  return {
    schemaVersion: result.schemaVersion,
    task: result.task,
    intakeSha256: result.intakeSha256,
    run: result.run,
    planSha256: result.planSha256,
    revision: result.revision,
    ...(Object.hasOwn(result, 'executionSha256') ? { executionSha256: result.executionSha256 } : {}),
  };
}

function save(intake: Intake, name: string, data: Fields): void {
  const raw = pretty(data);
  if (Buffer.byteLength(raw) > RECORDED_RUN_LIMIT) throw new InvalidInput('Feedback record is too large.');
  savePrivate(intake.records, name, raw);
}

function read(path: string): unknown {
  return json(readPrivate(path, 'Feedback record', RECORDED_RUN_LIMIT), 'Feedback record');
}

function stop(intake: Intake, result: VerificationRun, reason: StopReason): Response {
  const response = decision('stop', reason, stops[reason]);
  save(intake, feedbackStopFilename(intake, result.run), { ...identity(result), ...response });
  return response;
}

function previousStop(intake: Intake, result: VerificationRun): Response | undefined {
  const path = join(intake.records, feedbackStopFilename(intake, result.run));
  if (!present(path)) return;

  const saved = read(path);
  const reason = saved && typeof saved === 'object' && 'reason' in saved ? saved.reason : undefined;
  if (typeof reason !== 'string' || !Object.hasOwn(stops, reason)) throw new InvalidInput('Invalid stop record.');
  const response = decision('stop', reason, stops[reason as StopReason]);
  if (!isDeepStrictEqual(saved, { ...identity(result), ...response })) throw new InvalidInput('Invalid stop record.');
  return response;
}

export function packet(result: VerificationRun, execution: Binding, attempt: number) {
  const failures = result.checks
    .filter(row => row.required != null && row.required !== false && row.status === 'fail')
    .map(({ runnerCommand: _runnerCommand, ...row }) => row);
  return {
    ...identity(result), owner: execution.owner, method: execution.method, attempt,
    nextAction: result.nextAction, failures,
  };
}

// Slots belong to the task. Reconstruct prior packets from their own
// observations even when the active plan and candidate revision have changed.
export function history(intake: Intake, execution: Binding, pin: string): ReturnType<typeof packet>[] {
  const prefix = intake.task + '.repair@';
  const names = readdirSync(intake.records).filter(name => name.startsWith(prefix)).sort();
  return names.map((name, index) => {
    const attempt = index + 1;
    if (attempt > limit || name !== prefix + attempt + '.json') {
      throw new InvalidInput('Invalid repair history. Inspect the private records.');
    }
    const saved = read(join(intake.records, name));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new InvalidInput('Invalid repair record.');
    const run = slug((saved as Fields).run, 'Run id');
    const original = readRun(intake, run);
    const expected = packet(original, execution, attempt);
    if (original.state !== 'blocked' || original.executionSha256 !== pin ||
        expected.failures.length === 0 || !isDeepStrictEqual(saved, expected)) {
      throw new InvalidInput('Repair record does not match its original verification.');
    }
    return expected;
  });
}

// History is reconstructed under the task lock. The same failure set on
// another revision still counts, even if the explanation has changed.
type Packet = ReturnType<typeof packet>;
function repairBlock(request: Packet, prior: Packet[]): StopReason | 'already_assigned' | null {
  if (request.failures.length === 0) return 'incomplete';
  if (prior.some(item => item.run === request.run)) return 'already_assigned';
  if (request.attempt > limit) return 'budget_exhausted';
  const ids = request.failures.map(row => row.id);
  return prior.some(item => item.planSha256 === request.planSha256 &&
    isDeepStrictEqual(item.failures.map(row => row.id), ids)) ? 'repeated_failure' : null;
}

function assign(intake: Intake, result: VerificationRun, execution: Binding, pin: string): Feedback {
  const prior = history(intake, execution, pin);
  const attempt = prior.length + 1;
  const request = packet(result, execution, attempt);
  const blocked = repairBlock(request, prior);
  if (blocked === 'already_assigned') {
    return decision('stop', blocked, 'Inspect the existing repair with its owner; do not dispatch it again.');
  }
  if (blocked) return stop(intake, result, blocked);

  save(intake, intake.task + '.repair@' + attempt + '.json', request);
  return {
    action: 'repair',
    reason: 'required_failure',
    nextAction: 'Give the private packet to the sealed owner, then recheck the full plan in a new run.',
    attempt,
    remaining: limit - attempt,
  };
}

// The CLI and supervisor call this under the shared task lock.
export function decide(intake: Intake, options: Record<string, string>): Feedback {
  const result = readRun(intake, options['--run']!);
  ensureLatest(intake, result);
  const saved = previousStop(intake, result);
  if (saved) return saved;
  if (result.state === 'needs_input' || options['--access'] === 'needs_input') return stop(intake, result, 'needs_input');
  if (options['--access'] === 'denied') return stop(intake, result, 'permission_denied');

  const plan = currentPlan(intake);
  const [execution, pin] = validated(intake);
  if (result.planSha256 !== plan.planSha256) return decision('reverify', 'plan_changed', recheck);
  if (result.revision !== options['--revision']) return decision('reverify', 'revision_changed', recheck);

  validateRunChecks(intake, result, plan.criteria);
  if (result.state !== 'blocked' && result.state !== 'completed') return stop(intake, result, 'incomplete');
  if (result.executionSha256 !== pin) return decision('reverify', 'binding_changed', recheck);
  if (result.state === 'blocked') return assign(intake, result, execution, pin);

  // The user can confirm the destination later while retaining this result.
  if (!resolveDestination(intake)) {
    return decision('stop', 'destination_required', 'Confirm the repository and base explicitly with the destination command.');
  }
  try {
    localPrerequisites(intake, result, execution);
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return stop(intake, result, 'handoff_blocked');
  }
  return decision('handoff_ready', 'verified', 'Check publication authority separately before handoff.');
}

export async function feedback(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return usage;
  const options = optionsFor(args);
  const intake = intakeSnapshot(options['--intake']!);
  return withTask(intake, () => line(decide(intake, options)));
}
