import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Fields, INPUT_LIMIT, InvalidInput, descriptiveText, json, object,
  privateText, readPrivate, recordedTime, slug, version,
} from '../storage/files.js';
import type { Intake } from './intake.js';

export const RECORDED_RUN_LIMIT = 4 * INPUT_LIMIT;
export const STATES = ['running', 'interrupted', 'needs_input', 'blocked', 'completed'] as const;
export const SHA256 = /^[0-9a-f]{64}$/;
export const REVISION = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RUN_KEYS = [
  'planSha256', 'revision', 'state', 'nextAction', 'checks',
  'schemaVersion', 'task', 'run', 'intakeSha256', 'intakeSkillVersion', 'verifierSkillVersion', 'observedAt',
];

type State = (typeof STATES)[number];

export type VerificationRun = Fields & {
  task: string;
  run: string;
  planSha256: string;
  revision: string;
  observedAt: string;
  state: State;
  checks: Fields[];
};

function isRecord(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readRunFile(intake: Intake, run: string): unknown {
  slug(run, 'Run id');
  const path = join(intake.records, `${intake.task}.${run}.verification.json`);
  return json(readPrivate(path, 'Verification run', RECORDED_RUN_LIMIT), 'Verification run');
}

function matchesIntake(result: Fields, intake: Intake, run: string): boolean {
  return result.schemaVersion === 1 && result.task === intake.task &&
    result.run === run && result.intakeSha256 === intake.sha256;
}

export function readRun(intake: Intake, run: string): VerificationRun {
  const result = object(readRunFile(intake, run), RUN_KEYS, 'Verification run', ['executionSha256', 'priorRunCount']);
  if (!matchesIntake(result, intake, run) || result.intakeSkillVersion !== intake.skillVersion ||
      typeof result.planSha256 !== 'string' || result.planSha256.length !== 64 || !SHA256.test(result.planSha256)) {
    throw new InvalidInput('Verification run does not match the intake and frozen plan.');
  }
  version(result.verifierSkillVersion, 'Run verifier skill version');
  descriptiveText(result.observedAt, 'Run timestamp');
  if (!STATES.some(state => state === result.state) || typeof result.revision !== 'string' ||
      (result.revision.length !== 40 && result.revision.length !== 64) || !REVISION.test(result.revision)) {
    throw new InvalidInput('Invalid verification state or revision.');
  }
  privateText(result.nextAction, 'Next action', result.state === 'completed');
  if (!Array.isArray(result.checks) || !result.checks.every(isRecord)) {
    throw new InvalidInput('Verification run has invalid observations.');
  }
  return result as VerificationRun;
}

export function taskRunIds(intake: Intake): string[] {
  const prefix = `${intake.task}.`;
  const suffix = '.verification.json';
  return readdirSync(intake.records)
    .filter(name => name.length >= prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix))
    .map(name => name.slice(prefix.length, -suffix.length));
}

export function feedbackStopFilename(intake: Intake, run: string): string {
  return `${intake.task}.${run}.feedback-stop.json`;
}

function validRunCount(value: unknown, total: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < total;
}

// Recorded evidence stays in place, even after a later observation supersedes
// it. Check both wall-clock order and the append count when selecting a run.
export function ensureLatest(intake: Intake, selected: VerificationRun): void {
  const ids = taskRunIds(intake);
  const since = recordedTime(selected.observedAt);
  const invalid = 'Cannot establish verification order. Preserve and inspect the private records.';
  const stale = 'A later or tied verification exists. Re-verify in a new, unambiguous run.';
  if (since === null || !ids.includes(selected.run)) throw new InvalidInput(invalid);
  const count = selected.priorRunCount;
  if (Object.hasOwn(selected, 'priorRunCount')) {
    if (!validRunCount(count, ids.length)) throw new InvalidInput(invalid);
    if (count !== ids.length - 1) throw new InvalidInput(stale);
  }
  for (const id of ids) {
    if (id === selected.run) continue;
    const peer = readRunFile(intake, id);
    if (!isRecord(peer) || !matchesIntake(peer, intake, id)) throw new InvalidInput(invalid);
    const observedAt = recordedTime(peer.observedAt);
    if (observedAt === null) throw new InvalidInput(invalid);
    if (Object.hasOwn(peer, 'priorRunCount')) {
      if (!validRunCount(peer.priorRunCount, ids.length)) throw new InvalidInput(invalid);
      if (typeof count !== 'number' || peer.priorRunCount >= count) throw new InvalidInput(stale);
    }
    if (observedAt >= since) throw new InvalidInput(stale);
  }
}
