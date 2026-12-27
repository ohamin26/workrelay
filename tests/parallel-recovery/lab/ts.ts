import type { Drive, Outcome } from './contract.js';

// Results live in WorkRelay's run-bound store. The coordinator needs no
// second cursor: collect reads a completed receipt before dispatching.
export const drive: Drive = async ctx => {
  const pending = ctx.approved ? undefined : ctx.gatedId;
  const jobs = ctx.parts.filter(part => part.id !== pending).map(part => ctx.collect(part));
  const rows: Outcome[] = [];
  for (const result of await Promise.allSettled(jobs)) {
    if (result.status === 'rejected') throw result.reason;
    rows.push(result.value);
  }
  if (pending) return {state:'wait'};
  return {state:'joined', digest:ctx.join(rows)};
};
