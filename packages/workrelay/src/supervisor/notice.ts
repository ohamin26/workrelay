import { closeSync, constants, fstatSync, openSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Intake } from '../core/intake.js';
import {
  boundedUtf8, INPUT_LIMIT, InvalidInput, json, line, object, ownedDirectory, RecordInTransition, replacePrivate, savePrivate, slug,
  type Fields,
} from '../storage/files.js';

const states = ['running', 'verifying', 'restarting', 'repairing', 'verified', 'cancelled', 'needs_input'];
const providers = ['codex', 'claude'];
const nextAction = {
  permission_denied: 'Review the agent permissions before starting another run.',
  needs_input: 'Review the task privately and provide the missing decision.',
  agent_failed: 'Inspect the local agent run and decide whether to resume.',
  repeated_failure: 'Review the repeated verification failures before editing again.',
  budget_exhausted: 'Review the repair attempts and decide how to proceed.',
  checkpoint_invalid: 'Review the saved checkpoint and confirm the task can resume.',
  validation_failed: 'Review the local verification configuration and result.',
  restart_limit: 'Inspect the interruptions before starting another run.',
  timeout: 'Inspect the timed-out operation before starting another run.',
  binding_changed: 'Confirm the workspace, request and current verification plan.',
  workspace_invalid: 'Use a Git checkout root with an existing commit for local supervision.',
  incomplete: 'Review the outstanding verification checks.',
  destination_required: 'Confirm the repository and base branch for this task.',
  handoff_blocked: 'Review the handoff requirements and latest verified revision.',
  unknown_delivery: 'Inspect the existing worker and its private receipt before requesting any new delivery.',
  approval_required: 'Review the pending decision privately and resume with its wait and decision IDs.',
  review_required: 'Inspect the private task state and decide how to proceed.',
};
const reasons = [...Object.keys(nextAction), 'cancelled', 'interrupted', 'verified'];
const required = ['schemaVersion', 'task', 'intakeSha256', 'state', 'provider', 'reason', 'run',
  'restarts', 'repairs', 'notice'];

type NoticeInput = {
  state: string;
  reason: string | null;
  provider: string;
  restarts: number;
  repairs: number;
  run: string | null;
  waitId?: string;
};

function inputReason(reason: unknown): reason is keyof typeof nextAction {
  return typeof reason === 'string' && Object.hasOwn(nextAction, reason);
}

function stateRecord(intake: Intake, fields: NoticeInput): Fields {
  const { state, provider, restarts, repairs, run, waitId } = fields;
  let { reason } = fields;
  if (!states.includes(state) || !providers.includes(provider) ||
      ![restarts, repairs].every(count => Number.isSafeInteger(count) && count >= 0) ||
      (reason !== null && typeof reason !== 'string')) {
    throw new InvalidInput('Invalid supervisor status.');
  }
  if (run !== null) slug(run, 'Run id');
  if (waitId !== undefined) {
    if (state !== 'needs_input' || (reason !== 'approval_required' && reason !== 'needs_input')) {
      throw new InvalidInput('Unexpected supervisor approval wait.');
    }
    slug(waitId, 'Approval wait id');
  }

  let notice = null;
  if (state === 'needs_input') {
    const noticeReason = inputReason(reason) ? reason : 'review_required';
    reason = noticeReason;
    notice = { event: 'workrelay_decision_required', task: intake.task, provider, reason,
      nextAction: nextAction[noticeReason], ...(waitId === undefined ? {} : { waitId }) };
  } else if (reason !== null && !reasons.includes(reason)) {
    reason = 'review_required';
  }
  return {
    schemaVersion: 1, task: intake.task, intakeSha256: intake.sha256, state, provider, reason, run,
    restarts, repairs, notice, ...(waitId === undefined ? {} : { waitId }),
  };
}

function statusPath(intake: Intake): string {
  return join(intake.records, intake.task + '.supervisor-status.json');
}

function readRecord(intake: Intake): { data: Fields; raw: string } | null {
  let raw: string;
  try {
    const directory = ownedDirectory(intake.records);
    let fd: number;
    try {
      fd = openSync(statusPath(intake), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const named = ownedDirectory(intake.records);
      if (directory.dev === named.dev && directory.ino === named.ino) return null;
      throw new InvalidInput('Supervisor records directory is unavailable.');
    }

    try {
      const stat = fstatSync(fd, { bigint: true });
      if (!process.geteuid || !stat.isFile() || stat.uid !== BigInt(process.geteuid()) ||
          (stat.mode & 0o777n) !== 0o600n || stat.nlink > 2n) {
        throw new InvalidInput('Invalid private supervisor status file.');
      }
      // savePrivate links the first status before removing its temporary name.
      // Never read a linked file, even if the writer is about to unlink it.
      if (stat.nlink === 2n) throw new RecordInTransition('Linked supervisor status file.');
      // Atomic replacement may unlink this already open snapshot.
      raw = boundedUtf8(fd, INPUT_LIMIT, 'Supervisor status');
      const named = ownedDirectory(intake.records);
      if (directory.dev !== named.dev || directory.ino !== named.ino) {
        throw new InvalidInput('Supervisor records directory is unavailable.');
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof InvalidInput) throw error;
    throw new InvalidInput('Cannot read private supervisor status.');
  }
  const saved = object(json(raw, 'Supervisor status'), required, 'Supervisor status', ['waitId']);
  if (!isDeepStrictEqual(saved, stateRecord(intake, saved as NoticeInput))) {
    throw new InvalidInput('Supervisor status does not match this task.');
  }
  return { data: saved, raw };
}

export function readNotice(intake: Intake): Fields | null {
  return readRecord(intake)?.data ?? null;
}

// A supervisor lock serializes writes. Save before attempting to emit so a
// reader can still query the decision if the caller stopped reading stderr.
export function updateNotice(intake: Intake, fields: NoticeInput): Fields {
  const prior = readRecord(intake);
  const status = stateRecord(intake, fields);
  if (!isDeepStrictEqual(status, prior?.data)) {
    const path = statusPath(intake);
    if (prior) replacePrivate(path, line(status), prior.raw);
    else savePrivate(intake.records, basename(path), line(status));
  }
  if (status.notice && !isDeepStrictEqual(status.notice, prior?.data.notice)) {
    try {
      writeSync(2, line(status.notice));
    } catch (error) {
      if (!['EPIPE', 'EAGAIN'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
  }
  return status;
}
