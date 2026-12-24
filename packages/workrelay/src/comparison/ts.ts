import { join } from 'node:path';
import { InvalidInput, json, line, object, present, readPrivate, replacePrivate, savePrivate } from '../storage/files.js';
import type { Context, Outcome, Phase } from './protocol.js';

const CHECKPOINT = 'ts-checkpoint.json';
const IMMEDIATE_PHASES = ['start', 'verify', 'feedback', 'repair', 'verified', 'stopped'];
const WAIT_PHASES = {
  approval: 1,
  review: 2,
} as const;

function isWaitPhase(phase: unknown): phase is keyof typeof WAIT_PHASES {
  return typeof phase === 'string' && Object.hasOwn(WAIT_PHASES, phase);
}

function checkedPhase(value: unknown, version: Context['version']): Phase {
  if (isWaitPhase(value) && WAIT_PHASES[value] <= version) return value;
  if (typeof value === 'string' && IMMEDIATE_PHASES.includes(value)) return value as Phase;
  throw new InvalidInput('Invalid supervisor checkpoint phase.');
}

export async function drive(ctx: Context): Promise<Outcome> {
  const path = join(ctx.directory, CHECKPOINT);
  let raw: string;
  let phase: Phase;
  if (present(path)) {
    raw = readPrivate(path, 'Supervisor checkpoint');
    const checkpoint = object(json(raw, 'Supervisor checkpoint'), ['runId', 'phase'], 'Supervisor checkpoint');
    if (checkpoint.runId !== ctx.runId) throw new InvalidInput('Supervisor checkpoint belongs to another run.');
    phase = checkedPhase(checkpoint.phase, ctx.version);
  } else {
    phase = ctx.initial;
    raw = line({ runId: ctx.runId, phase });
    ctx.beforeFirstSave();
    savePrivate(ctx.directory, CHECKPOINT, raw);
  }

  while (phase !== 'verified' && phase !== 'stopped') {
    // The durable WorkRelay record behind step is authoritative. A crash
    // between an effect and checkpoint replacement replays the same step.
    let reference: string | undefined;
    if (isWaitPhase(phase)) {
      const decision = ctx.reference();
      if (decision === null) return 'waiting';
      reference = decision;
    }
    phase = checkedPhase(await ctx.step(phase, reference), ctx.version);
    const next = line({ runId: ctx.runId, phase });
    replacePrivate(path, next, raw);
    raw = next;
  }
  return phase;
}
