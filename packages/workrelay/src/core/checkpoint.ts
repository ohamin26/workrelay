import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  type Fields, INPUT_LIMIT, InvalidInput, json, line, object, present,
  privateText, readPrivate, replacePrivate, savePrivate, slug, withTask,
} from '../storage/files.js';
import { type Intake, intakeSnapshot } from './intake.js';
import { currentPlan } from './plan.js';
import { validated } from './route.js';
import { ensureLatest, readRun, taskRunIds } from './runs.js';

const LISTS = ['decisions', 'remaining', 'additionalRequirements'];
const FIELDS = [...LISTS, 'task', 'failures', 'lastCheck', 'lastRun', 'nextAction'];
const KEYS = ['schemaVersion', 'intakeSha256', 'executionSha256', 'planSha256', 'notes'];
const USAGE = `Usage: node workrelay.cjs checkpoint save --intake RECEIPT.json --notes NOTES.json
       node workrelay.cjs checkpoint resume --intake RECEIPT.json

Save a complete replacement summary or check TASK.checkpoint.json for
private reading. Never starts an agent, grants authority or prints notes.
`;

export function checkpointPath(intake: Intake): string {
  return join(intake.records, `${intake.task}.checkpoint.json`);
}

function validateNotes(intake: Intake, value: unknown): Fields {
  const notes = object(value, FIELDS, 'Checkpoint notes');
  if (notes.task !== intake.task) throw new InvalidInput('Notes belong to another task.');
  for (const key of LISTS) {
    const items = notes[key];
    if (!Array.isArray(items)) throw new InvalidInput('Expected a list of notes.');
    for (const item of items) privateText(item, 'Note');
  }
  if (!Array.isArray(notes.failures)) throw new InvalidInput('Expected a list of failed approaches.');
  for (const failure of notes.failures) {
    const fields = object(failure, ['approach', 'reason'], 'Failed approach');
    for (const field of Object.values(fields)) privateText(field, 'Failed approach or reason');
  }
  privateText(notes.lastCheck, 'Last check or next action');
  privateText(notes.nextAction, 'Last check or next action');
  if (notes.lastRun !== null) slug(notes.lastRun, 'Last run');
  return notes;
}

export function current(intake: Intake, value: unknown): Fields {
  const notes = validateNotes(intake, value);
  if (typeof notes.lastRun === 'string') {
    ensureLatest(intake, readRun(intake, notes.lastRun));
  } else if (taskRunIds(intake).length > 0) {
    throw new InvalidInput('Identify the latest verification run before resuming.');
  }
  return {
    schemaVersion: 1, intakeSha256: intake.sha256, executionSha256: validated(intake, true)[1],
    planSha256: currentPlan(intake).planSha256, notes,
  };
}

function decodeCheckpoint(intake: Intake, raw: string): Fields {
  const saved = object(json(raw, 'Task checkpoint'), KEYS, 'Task checkpoint');
  if (saved.schemaVersion !== 1 || saved.intakeSha256 !== intake.sha256) {
    throw new InvalidInput('Checkpoint does not match this intake.');
  }
  validateNotes(intake, saved.notes);
  return saved;
}

export function readCheckpoint(intake: Intake, path: string): Fields {
  return decodeCheckpoint(intake, readPrivate(path, 'Task checkpoint'));
}

export function checkpointContent(intake: Intake, rawNotes: string): string {
  const content = line(current(intake, json(rawNotes, 'Notes')));
  if (Buffer.byteLength(content) > INPUT_LIMIT) throw new InvalidInput('Checkpoint is too large.');
  return content;
}

export function saveCheckpoint(intake: Intake, path: string, rawNotes: string): void {
  const content = checkpointContent(intake, rawNotes);
  if (!present(path)) {
    savePrivate(intake.records, basename(path), content);
    return;
  }
  const previous = readPrivate(path, 'Task checkpoint');
  decodeCheckpoint(intake, previous);
  replacePrivate(path, content, previous);
}

export async function checkpoint(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return USAGE;
  const [command, option, receipt, flag, file] = args;
  const resume = command === 'resume' && args.length === 3;
  const save = command === 'save' && args.length === 5 && flag === '--notes' && file !== undefined;
  if (option !== '--intake' || receipt === undefined || (!resume && !save)) {
    throw new InvalidInput('Invalid checkpoint options. Use --help for usage.');
  }
  const intake = intakeSnapshot(receipt);
  const path = checkpointPath(intake);
  return withTask(intake, () => {
    if (save) {
      saveCheckpoint(intake, path, readPrivate(file, 'Notes'));
      return line({ status: 'saved' });
    }
    const saved = readCheckpoint(intake, path);
    if (!isDeepStrictEqual(saved, current(intake, saved.notes))) {
      throw new InvalidInput('The execution or plan has changed. Inspect the private records before resuming.');
    }
    return line({ status: 'recovered', publicationAuthority: 'not_granted' });
  });
}
