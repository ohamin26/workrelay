import type { Context, Outcome, Part, Result } from './contract.js'

type Input = Context & { restore(part: Part): Outcome | undefined }

// The caller has checked authority and the pinned plan under the supervisor lock.
// An absent receipt permits another read only. Writes never use this scheduler.
function decide({ parts, approved, gatedId }: Context, receipts: (Outcome | undefined)[]) {
  const ids = new Set(parts.map(part => part.id))
  if (ids.size !== parts.length || (gatedId !== undefined && !ids.has(gatedId))) {
    throw Error('Invalid branch plan')
  }
  const waiting = approved ? undefined : gatedId
  const pending: number[] = []
  parts.forEach((part, index) => {
    const receipt = receipts[index]
    if (receipt !== undefined) {
      if (receipt.id !== part.id || part.id === waiting) throw Error('Unexpected receipt')
    } else if (part.id !== waiting) {
      pending.push(index)
    }
  })
  return { pending, waiting }
}

export async function drive(ctx: Input): Promise<Result> {
  const receipts = ctx.parts.map(part => ctx.restore(part))
  const { pending, waiting } = decide(ctx, receipts)
  const results = await Promise.allSettled(pending.map(index => ctx.collect(ctx.parts[index]!)))
  for (const [i, result] of results.entries()) {
    if (result.status === 'rejected') throw result.reason
    const index = pending[i]!
    if (result.value.id !== ctx.parts[index]!.id) throw Error('Unexpected branch result')
    receipts[index] = result.value
  }
  if (waiting !== undefined) return { state: 'wait' }
  if (!receipts.every(row => row !== undefined)) throw Error('Missing branch result')
  return { state: 'joined', digest: ctx.join(receipts) }
}
