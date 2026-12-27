import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { intakeSnapshot, parseReceipt, REQUEST_LIMIT, type Intake } from '../core/intake.js';
import { matches } from '../core/request.js';
import { checkpointPath, current, readCheckpoint } from '../core/checkpoint.js';
import { currentPlan } from '../core/plan.js';
import { validated } from '../core/route.js';
import { InvalidInput, json, line, object, present, readPrivate, readRegular, savePrivate, sha256, type Fields } from '../storage/files.js';
import { claimPreparedTask, readJournal } from '../storage/journal.js';
import { withTaskLock } from '../storage/lock.js';
import type { SuperviseOptions } from './cli.js';

export function loadIntake(path: string): Intake {
  const name = basename(path);
  const records = realpathSync(dirname(path));
  const data = json(readPrivate(join(records, name), 'Intake'), 'Intake');
  if (!data || typeof data !== 'object' || !('format' in data)) return intakeSnapshot(path);
  const guard = data as Fields;
  const state = readJournal({ records, task: name.replace(/\.intake\.json$/, ''), intakeSha256: String(guard.intakeSha256) });
  if (!state.intake) throw new InvalidInput('Unbound supervisor receipt.');
  return parseReceipt(state.intake, records, name);
}

export function originalRequest(intake: Intake, file: string) {
  const text = readRegular(file, REQUEST_LIMIT, 'Original request');
  if (!matches(intake, text)) throw new InvalidInput('Original request changed.');
  return text;
}

export function checkpoint(intake: Intake) {
  const saved = readCheckpoint(intake, checkpointPath(intake));
  if (!isDeepStrictEqual(current(intake, saved.notes), saved)) throw new InvalidInput('Checkpoint changed.');
  return saved.notes as Fields;
}

export function revocationFile(run: {task: string; runId: string}) {
  return run.task + '.revoked-' + run.runId + '.json';
}

export function readSupervision(input: Intake) {
  const file = join(input.records, input.task + '.supervision.json');
  return object(json(readPrivate(file, 'Supervision binding'), 'Supervision binding'),
    ['schemaVersion','records','task','intakeSha256','runId','provider','plan','execution','workspace',
      'validator','validatorSha256','validatorPath','live','verifyFirst','guidance'], 'Supervision binding');
}

export function claimedSupervision(input: Intake, provider: string) {
  const {records, task, sha256: intakeSha256} = input;
  const journal = readJournal({records, task, intakeSha256});
  const binding = readSupervision(input);
  if (binding.schemaVersion !== 1 || binding.records !== records || binding.task !== task ||
      binding.intakeSha256 !== intakeSha256 || binding.runId !== journal.run.runId ||
      binding.provider !== provider || binding.execution !== journal.executionSha256 ||
      typeof binding.plan !== 'string' || typeof binding.live !== 'boolean' ||
      typeof binding.verifyFirst !== 'boolean') throw new InvalidInput('Supervisor binding changed.');
  const mode = {live:binding.live, verifyFirst:binding.verifyFirst, planSha256:binding.plan};
  return {journal, mode, validatorPath:binding.validatorPath};
}

function identity(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (realpathSync(path) !== path) throw new InvalidInput('Changed path.');
  return [String(stat.dev), String(stat.ino)];
}

// Keep the entry binding independent of the last completed step. In particular
// a new invocation cannot reset the counters by asking for a new run.
export async function openTask(input: Intake, opts: SuperviseOptions, live: boolean) {
  const {task, records, sha256: intakeSha256} = input;
  const key = {task, records, intakeSha256};
  const path = join(records, task + '.supervision.json');
  const [binding, pin] = validated(input);
  const workspace = binding.workspace;
  if (binding.method !== 'native' || binding.owner !== 'current-agent' || workspace !== input.workspace.path ||
      records === workspace || records.startsWith(workspace + '/')) throw new InvalidInput('Invalid native binding.');
  const plan = currentPlan(input);
  const bindingData = () => ({
    schemaVersion: 1, ...key, provider: opts.provider, plan: plan.planSha256, execution: pin,
    workspace: identity(workspace), validator: identity(opts.validator),
    validatorSha256: sha256(readFileSync(opts.validator)), validatorPath: opts.validator, live,
    verifyFirst: opts.verifyFirst, guidance: opts.guidance,
  });
  const expected = bindingData();
  const seal = await withTaskLock(records, task, () => {
    originalRequest(input, opts.request);
    if (loadIntake(opts.intake).sha256 !== intakeSha256 || validated(input)[1] !== pin ||
        currentPlan(input).planSha256 !== plan.planSha256) throw new InvalidInput('Changed native task.');
    if (opts.resume !== present(path)) throw new InvalidInput('A distinct run or resume request is required.');
    let raw: string;
    if (!opts.resume) {
      checkpoint(input);
      raw = line({ ...expected, runId: randomUUID() });
      savePrivate(records, basename(path), raw);
    } else {
      raw = readPrivate(path, 'Supervision binding');
    }
    const {runId, ...data} = object(json(raw, 'Supervision binding'), [...Object.keys(expected), 'runId'], 'Supervision binding');
    if (typeof runId !== 'string' || !isDeepStrictEqual(data, expected)) throw new InvalidInput('Supervisor inputs changed.');
    const intake = readPrivate(join(records, task + '.intake.json'), 'Intake');
    if (sha256(intake) === intakeSha256) {
      checkpoint(input);
      claimPreparedTask({ ...key, executionSha256: pin, intake }, runId);
    }
    return {runId, raw};
  });
  const run = { ...key, runId: seal.runId };
  function checked() {
    const state = readJournal(key);
    if (state.run.runId !== run.runId || state.executionSha256 !== pin || readPrivate(path, 'Supervision binding') !== seal.raw ||
        !isDeepStrictEqual(bindingData(), expected) || validated(input)[1] !== pin ||
        currentPlan(input).planSha256 !== plan.planSha256) throw new InvalidInput('Supervisor binding changed.');
    originalRequest(input, opts.request);
    return state;
  }
  checked();
  return { input, workspace, run, binding, pin, plan, checked };
}
export type Task = Awaited<ReturnType<typeof openTask>>;
