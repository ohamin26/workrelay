import { join } from 'node:path';
import { InvalidInput, line, present, readPrivate, slug } from '../storage/files.js';
import { resolveDestination } from './destination.js';
import { localPrerequisites } from './eligibility.js';
import { type Intake, intakeSnapshot } from './intake.js';
import { currentPlan, planFilename, revisionPins } from './plan.js';
import { type Binding, validated, validatedSelection, workspacePath } from './route.js';
import type { VerificationRun } from './runs.js';
import { completedRun } from './verification.js';

const USAGE = `Usage: node workrelay.cjs status --intake RECEIPT.json [--run RUN]

Inspect local WorkRelay records without changing them or running any tools.
A run is never selected implicitly. Action eligibility is advisory and local:
status does not grant approval, validate future inputs, or check GitHub.
not_verified means the selected run does not qualify as completed evidence;
it is not an exact progress or implementation state.
`;

type RouteState = 'valid' | 'unsealed' | 'missing' | 'invalid';
type PlanState = 'valid' | 'missing' | 'invalid';
type RunState = 'not_selected' | 'missing' | 'verified' | 'not_verified';

type Action = { status: 'allowed' | 'blocked'; reason: string };

function action(allowed: boolean, reason: string): Action {
  return { status: allowed ? 'allowed' : 'blocked', reason };
}

function argumentsFor(args: string[]): { receipt: string; run: string | null } {
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!;
    const value = args[i + 1];
    if ((key !== '--intake' && key !== '--run') || options.has(key) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid or repeated status option. Use --help for usage.');
    }
    options.set(key, value);
  }
  const receipt = options.get('--intake');
  if (!receipt) throw new InvalidInput('A private intake receipt is required.');
  const run = options.get('--run');
  return { receipt, run: run === undefined ? null : slug(run, 'Run id') };
}

function inspectRoute(intake: Intake): [RouteState, Action] {
  const path = join(intake.records, `${intake.task}.execution.json`);
  const execution = present(path);
  const sealed = present(join(intake.records, `${intake.task}.execution-seal.json`));
  try {
    if (sealed) {
      validated(intake, true);
      return ['valid', action(true, 'Reuse only the existing sealed selection; routing does not start implementation.')];
    }
    if (execution) {
      validatedSelection(intake, readPrivate(path, 'Execution binding'), true);
      return ['unsealed', action(true, 'Explicitly retry the original selection to revalidate and seal the existing route.')];
    }
    workspacePath(intake);
    const reason = intake.implementationMethod === 'pstack'
      ? 'Select the trusted installed plugin and supported skill explicitly for pstack routing.'
      : 'Select a route in the recorded workspace; no execution binding exists yet.';
    return ['missing', action(true, reason)];
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return [execution || sealed ? 'invalid' : 'missing', action(false, error.message)];
  }
}

function inspectPlan(intake: Intake): [PlanState, Action] {
  try {
    if (!present(join(intake.records, planFilename(intake.task)))) {
      if (revisionPins(intake).length) {
        return ['invalid', action(false, 'The original plan is missing. Inspect the private revision history.')];
      }
      return ['missing', action(true, 'Provide verification criteria to freeze a new plan.')];
    }
    currentPlan(intake);
    return ['valid', action(false, 'A valid plan already exists; frozen plans are never overwritten.')];
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return ['invalid', action(false, error.message)];
  }
}

function handoff(intake: Intake, completed: VerificationRun, execution: Binding): Action {
  try {
    localPrerequisites(intake, completed, execution);
    return action(true, 'Local prerequisites pass; status does not check submitted checkout or branch, GitHub or publication authority.');
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return action(false, error.message);
  }
}

function inspectRun(intake: Intake, run: string | null): [RunState, Action] {
  if (!run) return ['not_selected', action(false, 'Select an explicit run with --run.')];
  if (!present(join(intake.records, `${intake.task}.${run}.verification.json`))) {
    return ['missing', action(false, 'No verification record exists for the selected run.')];
  }
  try {
    const [completed, execution] = completedRun(intake, run);
    return ['verified', handoff(intake, completed, execution)];
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return ['not_verified', action(false, error.message)];
  }
}

function recordCompletion(routeState: RouteState, planState: PlanState, runState: RunState): Action {
  if (planState !== 'valid') return action(false, 'A valid frozen plan is required.');
  if (routeState !== 'valid') return action(false, 'A valid sealed execution binding is required.');
  if (runState === 'not_selected') return action(false, 'Select an explicit unused run ID with --run.');
  if (runState !== 'missing') return action(false, 'The selected run already exists; observations are never overwritten.');
  return action(true, 'The run ID is unused; recording completion still requires valid results and passing required checks.');
}

export function status(args: string[]): string {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return USAGE;
  const { receipt, run } = argumentsFor(args);
  const intake = intakeSnapshot(receipt);
  const [route, routeAction] = inspectRoute(intake);
  const [plan, planAction] = inspectPlan(intake);
  const [runState, handoffAction] = inspectRun(intake, run);
  return line({
    task: intake.task, run,
    state: { route, plan, run: runState, destination: resolveDestination(intake) ? 'selected' : 'unselected' },
    actions: { route: routeAction, plan: planAction, recordCompletion: recordCompletion(route, plan, runState), handoff: handoffAction },
  });
}
