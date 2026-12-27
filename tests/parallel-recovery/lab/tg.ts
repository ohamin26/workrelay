import { Annotation, Command, END, Send, START, StateGraph, interrupt, isInterrupted } from '@langchain/langgraph';
import { GraphCheckpointer } from './packages/workrelay/src/feasibility/graph-checkpointer.js';
import type { Drive, Outcome } from './contract.js';

const schema = Annotation.Root({
  ids: Annotation<string[]>(),
  partId: Annotation<string>(),
  results: Annotation<Outcome[]>({
    reducer: (previous, next) => previous.concat(next),
    default: () => [],
  }),
});

export const drive: Drive = async ctx => {
  const parts = new Map(ctx.parts.map(part => [part.id, part]));
  const ids = Array.from(parts.keys()).sort();
  if (parts.size !== ctx.parts.length) throw new Error('Duplicate branch ID.');

  const config = { configurable: { thread_id: ctx.runId }, durability: 'sync' as const };
  let resumingApproval = false;
  let collectionError: { original: unknown } | undefined;
  const graph = new StateGraph(schema)
    .addNode('collect', async ({ partId }) => {
      const part = parts.get(partId);
      if (!part) throw new Error('Unknown branch ID.');
      if (partId === ctx.gatedId && (!ctx.approved || resumingApproval)) {
        const signal = interrupt<string, string>(partId);
        if (!ctx.approved || signal !== partId) throw new Error('Branch approval missing.');
      }

      try {
        const { id, digest } = await ctx.collect(part);
        if (id !== partId || !/^[0-9a-f]{64}$/.test(digest)) throw new Error('Invalid branch result.');
        return { results: [{ id, digest }] };
      } catch (error) {
        // Return the original failure to the lab driver without persisting its contents.
        collectionError ??= { original: error };
        throw new Error('Branch collection failed.');
      }
    })
    .addConditionalEdges(START, state => state.ids.length
      ? state.ids.map(id => new Send('collect', { partId: id }))
      : END, ['collect', END])
    .addEdge('collect', END)
    .compile({ checkpointer: new GraphCheckpointer(ctx.store, ctx.runId) });

  const saved = await graph.getState(config);
  const pending = saved.tasks.flatMap(task => task.interrupts);
  const checkpointIds = saved.values.ids as string[] | undefined;
  if (checkpointIds && (checkpointIds.length !== ids.length || ids.some((id, i) => id !== checkpointIds[i]))) {
    throw new Error('Branch set changed.');
  }
  if (pending.length > 0) {
    if (pending.length !== 1 || !ctx.gatedId || pending[0]?.value !== ctx.gatedId) {
      throw new Error('Unexpected branch approval wait.');
    }
    if (!ctx.approved) return { state: 'wait' };
    resumingApproval = true;
  }

  let output: typeof schema.State;
  try {
    if (!saved.createdAt) {
      output = await graph.invoke({ ids }, config);
    } else if (resumingApproval) {
      output = await graph.invoke(new Command({ resume: ctx.gatedId }), config);
    } else if (saved.next.length > 0) {
      output = await graph.invoke(null, config);
    } else {
      output = saved.values as typeof schema.State;
    }
  } catch (error) {
    if (collectionError) throw collectionError.original;
    throw error;
  }
  if (isInterrupted(output)) return { state: 'wait' };

  // The common join validates the durable evidence against the pinned task.
  const results = output.results ?? [];
  const byId = new Map(results.map(row => [row.id, row]));
  if (results.length !== ids.length || byId.size !== ids.length) {
    throw new Error('Incomplete or duplicate branch results.');
  }
  const rows = ids.map(id => {
    const row = byId.get(id);
    if (!row) throw new Error('Missing branch result.');
    return row;
  });
  return { state: 'joined', digest: ctx.join(rows) };
};
