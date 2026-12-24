import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  descriptiveText, INPUT_LIMIT, InvalidInput, json, line, now, object,
  pretty, readPrivate, readRegular, recordedTime, RecordError, replacePrivate,
  savePrivate, sha256, SKILL_VERSION, slug, version, withTask,
} from '../storage/files.js';
import type { Fields } from '../storage/files.js';
import { intakeSnapshot } from './intake.js';
import type { Criterion, Intake } from './intake.js';

const PLAN_KEYS = ['schemaVersion', 'task', 'intakeSha256', 'intakeSkillVersion',
  'verifierSkillVersion', 'createdAt', 'criteria'];
const CRITERION_KEYS = ['id', 'kind', 'required', 'method', 'outcome'];
const REVISION_KEYS = ['schemaVersion', 'task', 'intakeSha256', 'verifierSkillVersion',
  'planVersion', 'createdAt', 'change', 'userApproval'];
const CHANGE_KEYS = ['previousPlanSha256', 'summary', 'reason', 'criteria'];
const DIGEST = /^[a-f0-9]{64}$/;
const RUNNER_WARNING = 'The archived runner cannot certify a revised plan. Required runner checks prevent this revision.';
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

export type Plan = { planVersion: number; planSha256: string; criteria: Criterion[] };

type Proposal = {
  proposalSha256: string;
  previousCriteria: Criterion[];
  criteria: Criterion[];
  change: Fields;
  runnerWarning?: string;
};

function planFilename(task: string): string {
  return `${task}.verification-plan.json`;
}

function approvalLog(task: string): string {
  return `${task}.approved-plans.sha256`;
}

function revisionPins(intake: Intake): [string, string][] {
  const prefix = `${intake.task}.verification-plan@`;
  const files = readdirSync(intake.records);
  const names = files.filter(name => name.startsWith(prefix));
  const log = approvalLog(intake.task);
  if (names.length === 0 && !files.includes(log)) return [];

  const raw = readPrivate(join(intake.records, log), 'Approval log');
  const pins = raw.slice(0, -1).split('\n');
  if (!raw.endsWith('\n') || Buffer.byteLength(raw) !== pins.length * 65 || !pins.every(pin => DIGEST.test(pin))) {
    throw new InvalidInput('Invalid verification approval log.');
  }
  const expected = pins.map((pin, index): [string, string] => [`${prefix}${index + 2}.json`, pin]);
  if (!isDeepStrictEqual(names.sort(), expected.map(([name]) => name).sort())) {
    throw new InvalidInput('Incomplete or ambiguous verification plan history.');
  }
  return expected;
}

export function validatedCriteria(value: unknown): Criterion[] {
  if (!Array.isArray(value)) throw new InvalidInput('Criteria must be an array.');
  const ids = new Set<string>();
  let scope = false;
  for (const item of value) {
    const check = object(item, CRITERION_KEYS, 'Criterion', ['runnerCommand']);
    const id = slug(check.id, 'Criterion id');
    if (ids.has(id)) throw new InvalidInput('Criterion ids must be unique.');
    ids.add(id);
    if ((check.kind !== 'behavior' && check.kind !== 'scope') || typeof check.required !== 'boolean') {
      throw new InvalidInput('Each criterion must have a valid kind and boolean required flag.');
    }
    if (check.kind === 'scope') {
      if (!check.required) throw new InvalidInput('Scope criteria must be required.');
      scope = true;
    }
    descriptiveText(check.method, 'Criterion method or outcome');
    descriptiveText(check.outcome, 'Criterion method or outcome');
    if (Object.hasOwn(check, 'runnerCommand')) {
      const command = check.runnerCommand;
      if (typeof command !== 'string' || !command.replace(/^[\t-\r ]+|[\t-\r ]+$/g, '') ||
          /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/u.test(command)) {
        throw new InvalidInput('Runner command must be nonempty single-line text.');
      }
    }
  }
  if (!scope) throw new InvalidInput('At least one required scope criterion is needed.');
  return value as Criterion[];
}

export function freezePlan(intake: Intake, rawCriteria: string): Omit<Plan, 'planVersion'> {
  if (revisionPins(intake).length !== 0) throw new RecordError('Preserve the original plan and revision history.');
  const extra = json(rawCriteria, 'Criteria');
  if (!Array.isArray(extra)) throw new InvalidInput('Criteria must be an array.');
  const criteria = validatedCriteria([...intake.profileCriteria, ...extra]);
  const content = pretty({
    schemaVersion: 1, task: intake.task, intakeSha256: intake.sha256,
    intakeSkillVersion: intake.skillVersion, verifierSkillVersion: SKILL_VERSION,
    createdAt: now(), criteria,
  });
  if (Buffer.byteLength(content) > INPUT_LIMIT) throw new InvalidInput('Verification plan is too large.');
  savePrivate(intake.records, planFilename(intake.task), content);
  return { planSha256: sha256(content), criteria };
}

function originalPlan(intake: Intake): Plan {
  const raw = readPrivate(join(intake.records, planFilename(intake.task)), 'Verification plan');
  const plan = object(json(raw, 'Verification plan'), PLAN_KEYS, 'Verification plan');
  if (plan.schemaVersion !== 1 || plan.task !== intake.task || plan.intakeSha256 !== intake.sha256 ||
      plan.intakeSkillVersion !== intake.skillVersion) {
    throw new InvalidInput('Verification plan does not match the intake receipt.');
  }
  descriptiveText(plan.createdAt, 'Plan timestamp');
  version(plan.verifierSkillVersion, 'Plan verifier skill version');
  const criteria = validatedCriteria(plan.criteria);
  if (!isDeepStrictEqual(criteria.slice(0, intake.profileCriteria.length), intake.profileCriteria)) {
    throw new InvalidInput('Verification plan does not contain the frozen profile criteria.');
  }
  return { planVersion: 1, planSha256: sha256(raw), criteria };
}

function proposalFor(intake: Intake, current: Plan, data: unknown): Proposal {
  const change = object(data, CHANGE_KEYS, 'Plan change');
  if (change.previousPlanSha256 !== current.planSha256) {
    throw new InvalidInput('Plan change has a stale parent. Read the current plan and request a new decision.');
  }
  descriptiveText(change.summary, 'Plan change summary or reason');
  descriptiveText(change.reason, 'Plan change summary or reason');
  if (!Array.isArray(change.criteria)) throw new InvalidInput('Criteria must be an array.');
  const criteria = validatedCriteria([...intake.profileCriteria, ...change.criteria]);
  // Equality ignores criterion order. Digests still use the submitted order and keys.
  const byId = new Map(current.criteria.map(criterion => [criterion.id, criterion]));
  if (byId.size === criteria.length && criteria.every(criterion => isDeepStrictEqual(byId.get(criterion.id), criterion))) {
    throw new InvalidInput('The proposal must change verification criteria.');
  }
  return {
    proposalSha256: sha256(line(change).slice(0, -1)),
    previousCriteria: current.criteria,
    criteria,
    change,
  };
}

function proposeChange(intake: Intake, file: string, current = currentPlan(intake)): Proposal {
  const raw = readRegular(file, INPUT_LIMIT, 'Plan change');
  const proposal = proposalFor(intake, current, json(raw, 'Plan change'));
  if (proposal.criteria.some(check => check.required && Object.hasOwn(check, 'runnerCommand'))) {
    proposal.runnerWarning = RUNNER_WARNING;
  }
  return proposal;
}

function validateApproval(data: unknown, proposal: Proposal): void {
  const approval = object(data, ['proposalSha256', 'reference'], 'User approval');
  slug(approval.reference, 'User approval reference');
  if (approval.proposalSha256 !== proposal.proposalSha256) {
    throw new InvalidInput('User approval does not match this proposal. Review the change again.');
  }
}

export function currentPlan(intake: Intake): Plan {
  try {
    let current = originalPlan(intake);
    for (const [name, pin] of revisionPins(intake)) {
      const raw = readPrivate(join(intake.records, name), 'Plan revision');
      const digest = sha256(raw);
      const revision = object(json(raw, 'Plan revision'), REVISION_KEYS, 'Plan revision');
      const nextVersion = current.planVersion + 1;
      if (pin !== digest || revision.schemaVersion !== 1 || revision.task !== intake.task ||
          revision.intakeSha256 !== intake.sha256 || revision.planVersion !== nextVersion ||
          recordedTime(revision.createdAt) === null) {
        throw new InvalidInput('Plan revision does not match its digest, intake or version.');
      }
      version(revision.verifierSkillVersion, 'Revision verifier skill version');
      const proposal = proposalFor(intake, current, revision.change);
      validateApproval(revision.userApproval, proposal);
      current = { planVersion: nextVersion, planSha256: digest, criteria: proposal.criteria };
    }
    return current;
  } catch (error) {
    if (error instanceof Error && typeof (error as NodeJS.ErrnoException).code === 'string') {
      throw new InvalidInput('Cannot read the private plan history.');
    }
    throw error;
  }
}

export function revisePlan(intake: Intake, options: Record<string, string>): Plan {
  const current = currentPlan(intake);
  const proposal = proposeChange(intake, options['--change']!, current);
  if (proposal.runnerWarning) throw new InvalidInput(proposal.runnerWarning);
  const approval = { proposalSha256: options['--approve-change'], reference: options['--approval-ref'] };
  validateApproval(approval, proposal);

  const planVersion = current.planVersion + 1;
  const content = pretty({
    schemaVersion: 1, task: intake.task, intakeSha256: intake.sha256,
    verifierSkillVersion: SKILL_VERSION, planVersion, createdAt: now(),
    change: proposal.change, userApproval: approval,
  });
  if (Buffer.byteLength(content) > INPUT_LIMIT) throw new InvalidInput('Plan revision is too large.');
  const planSha256 = sha256(content);
  const pin = planSha256 + '\n';
  const name = approvalLog(intake.task);
  const path = join(intake.records, name);
  let previous = '';
  if (current.planVersion > 1) {
    previous = readPrivate(path, 'Approval log');
    if (lstatSync(path).nlink !== 1 || Buffer.byteLength(previous) !== (planVersion - 2) * 65 ||
        !previous.endsWith(current.planSha256 + '\n') || Buffer.byteLength(previous + pin) > INPUT_LIMIT) {
      throw new RecordError('Cannot safely extend the approval log.');
    }
  }
  // Publish the revision before its pin under the task lock. A crash between
  // the writes leaves a mismatch that blocks every plan reader.
  savePrivate(intake.records, `${intake.task}.verification-plan@${planVersion}.json`, content);
  if (current.planVersion === 1) savePrivate(intake.records, name, pin);
  else replacePrivate(path, previous + pin, previous);
  return { planVersion, planSha256, criteria: proposal.criteria };
}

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
    default: throw new InvalidInput('Verification recording is not available in the migration candidate yet.');
  }
}
