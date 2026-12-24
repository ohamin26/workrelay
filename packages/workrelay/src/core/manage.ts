import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  INPUT_LIMIT, InvalidInput, RecordError, descriptiveText, json, line, present,
  readPrivate, readRegular, sha256, slug, withTask,
} from '../storage/files.js';
import {
  checkpointContent, checkpointPath, current, readCheckpoint, saveCheckpoint,
} from './checkpoint.js';
import { type Intake, intake, intakeSnapshot, profileCriteria, saveSnapshot } from './intake.js';
import { currentPlan, freezePlan, revisePlan, validatedCriteria } from './plan.js';
import { matches } from './request.js';
import { bindOnce, binding, validated } from './route.js';

type Operation = 'prepare' | 'change' | 'save' | 'recover';
const OPTIONS: Record<Operation, { required: string[]; optional: string[] }> = {
  prepare: { required: ['--profile', '--task', '--file', '--criteria', '--record'], optional: ['--target', '--base'] },
  change: { required: ['--intake', '--request', '--change', '--approve-change', '--approval-ref', '--notes'], optional: [] },
  save: { required: ['--intake', '--request', '--notes'], optional: [] },
  recover: { required: ['--intake', '--request'], optional: [] },
};
const USAGE = `Usage: node workrelay.cjs manage prepare --profile PROFILE --task TASK --file ORIGINAL
                                [--target OWNER/REPO --base BRANCH] --criteria CRITERIA --record
       node workrelay.cjs manage change --intake RECEIPT --request ORIGINAL --change PROPOSAL
                                --approve-change DIGEST --approval-ref REF --notes NOTES
       node workrelay.cjs manage save --intake RECEIPT --request ORIGINAL --notes NOTES
       node workrelay.cjs manage recover --intake RECEIPT --request ORIGINAL

Use the local native workflow with either provider. Recovery output contains
private notes. Plan changes require the exact proposal approved by the user.
`;

function parseOptions(args: string[]): { operation: Operation; options: Record<string, string> } {
  const operation = args[0] as Operation;
  if (!Object.hasOwn(OPTIONS, operation)) throw new InvalidInput('Unknown management operation.');
  const { required, optional } = OPTIONS[operation];
  const options: Record<string, string> = {};
  for (let i = 1; i < args.length; i++) {
    const flag = args[i]!;
    const value = flag === '--record' ? 'true' : args[++i];
    if ((!required.includes(flag) && !optional.includes(flag)) ||
        Object.hasOwn(options, flag) || !value || value.startsWith('--')) {
      throw new InvalidInput('Invalid management options. Use --help for usage.');
    }
    options[flag] = value;
  }
  if (required.some(flag => !Object.hasOwn(options, flag))) {
    throw new InvalidInput('Management operation is missing a required option.');
  }
  return { operation, options };
}

async function prepare(options: Record<string, string>): Promise<string> {
  const intakeOptions = ['--profile', '--task', '--file', '--target', '--base'];
  const raw = intake(Object.entries(options).filter(([flag]) => intakeOptions.includes(flag)).flat());
  // The preview is built locally from the same input validated by the intake
  // command. Only these fields are required for preparing a managed task.
  const preview = json(raw, 'Intake preview') as Record<string, unknown>;
  if ((preview.implementationMethod ?? 'native') !== 'native') {
    throw new InvalidInput('Managed preparation requires a native profile.');
  }
  const records = descriptiveText(preview.recordsDir, 'Records directory');
  const task = slug(preview.task, 'Task ID');
  const path = join(records, `${task}.intake.json`);
  const input = readRegular(options['--criteria']!, INPUT_LIMIT, 'Criteria');
  const extra = json(input, 'Criteria');
  if (!Array.isArray(extra)) throw new InvalidInput('Criteria must be an array.');
  const criteria = validatedCriteria([...profileCriteria(preview.verification), ...extra]);

  if (!present(path)) saveSnapshot(raw, records, task);
  const selected = intakeSnapshot(path);
  if (selected.sha256 !== sha256(raw)) throw new RecordError('Existing intake differs from the prepared inputs.');
  const plan = await withTask(selected, () => {
    const route = binding({}, selected);
    if (['execution', 'execution-seal'].some(key => present(join(records, `${task}.${key}.json`))) &&
        !isDeepStrictEqual(validated(selected, true)[0], route)) {
      throw new InvalidInput('Managed preparation requires the existing native owner.');
    }
    if (!present(join(records, `${task}.verification-plan.json`))) freezePlan(selected, input);
    const plan = currentPlan(selected);
    if (plan.planVersion !== 1 || !isDeepStrictEqual(plan.criteria, criteria)) {
      throw new RecordError('Existing plan differs from the prepared criteria.');
    }
    bindOnce(selected, route);
    return plan;
  });
  return line({ status: 'prepared', intake: path, plan });
}

function verifyRequest(intake: Intake, request: string): void {
  const text = readRegular(request, INPUT_LIMIT, 'Original request');
  if (!matches(intake, text)) throw new InvalidInput('The original request does not match this intake.');
  const [route] = validated(intake, true);
  if (route.method !== 'native' || route.owner !== 'current-agent') {
    throw new InvalidInput('Managed operations require a native current-agent task.');
  }
}

export async function manage(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return USAGE;
  const { operation, options } = parseOptions(args);
  if (operation === 'prepare') return prepare(options);
  const intake = intakeSnapshot(options['--intake']!);
  const path = checkpointPath(intake);
  return withTask(intake, () => {
    verifyRequest(intake, options['--request']!);
    if (operation === 'recover') {
      const saved = readCheckpoint(intake, path);
      if (!isDeepStrictEqual(saved, current(intake, saved.notes))) {
        throw new InvalidInput('The checkpoint does not match the current task.');
      }
      return line({ status: 'recovered', notes: saved.notes, plan: currentPlan(intake) });
    }
    const notes = readPrivate(options['--notes']!, 'Notes');
    if (operation === 'save') {
      saveCheckpoint(intake, path, notes);
      return line({ status: 'saved' });
    }

    // Validate notes and any existing checkpoint before storing the approved
    // revision. If interrupted after revision, a stale summary blocks recovery.
    checkpointContent(intake, notes);
    if (present(path)) readCheckpoint(intake, path);
    const plan = revisePlan(intake, options);
    saveCheckpoint(intake, path, notes);
    return line({ status: 'changed', plan });
  });
}
