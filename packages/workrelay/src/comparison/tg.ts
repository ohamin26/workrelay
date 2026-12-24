import { Annotation, Command, END, START, StateGraph, interrupt } from '@langchain/langgraph';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { GraphCheckpointer } from '../feasibility/graph-checkpointer.js';
import { INPUT_LIMIT, line, ownedDirectory, present, readPrivate, replacePrivate, savePrivate, slug } from '../storage/files.js';
import type { Context, Drive, Phase } from './protocol.js';

const schema = Annotation.Root({
  runId: Annotation<string>(),
  phase: Annotation<Phase>(),
  reference: Annotation<string | null>(),
});
type GraphState = typeof schema.State;
type NextNode = 'execute' | 'awaitReference' | typeof END;

function checkpointDirectory(directory: string) {
  ownedDirectory(directory);
  return {
    read<T>(name: string): T | undefined {
      const path = join(directory, name);
      return present(path) ? JSON.parse(readPrivate(path, 'Graph checkpoint')) as T : undefined;
    },
    write(name: string, value: unknown): void {
      const path = join(directory, name);
      const data = line(value);
      if (Buffer.byteLength(data) > INPUT_LIMIT) throw new Error('Graph checkpoint exceeds its size limit.');
      if (present(path)) replacePrivate(path, data, readPrivate(path, 'Graph checkpoint'));
      else savePrivate(directory, name, data);
    },
    delete(name: string): void {
      const path = join(directory, name);
      if (present(path)) unlinkSync(path);
    },
  };
}

export const drive: Drive = async context => {
  const thread = slug(context.runId, 'Graph execution ID');
  if ((context.version !== 1 && context.version !== 2) ||
      (context.initial !== 'start' && context.initial !== 'verify')) throw new Error('Invalid graph configuration.');
  const routes: Partial<Record<Phase, NextNode>> = {
    start: 'execute', verify: 'execute', feedback: 'execute', repair: 'execute',
    approval: 'awaitReference', verified: END, stopped: END,
  };
  if (context.version === 2) routes.review = 'awaitReference';
  const checkpointer = new GraphCheckpointer(checkpointDirectory(context.directory), thread, context.beforeFirstSave);
  const config = { configurable: { thread_id: thread }, durability: 'sync' as const, recursionLimit: 100 };

  function node(phase: unknown): NextNode {
    if (typeof phase !== 'string' || !Object.hasOwn(routes, phase)) throw new Error('Invalid graph phase.');
    return routes[phase as Phase]!;
  }

  function validate(state: GraphState): NextNode {
    if (state.runId !== thread) throw new Error('Graph execution ID differs from the attempt.');
    const target = node(state.phase);
    if (state.reference !== null) {
      if (target !== 'awaitReference') throw new Error('Unexpected decision reference in graph state.');
      slug(state.reference, 'Decision reference');
    }
    return target;
  }

  const graph = new StateGraph(schema)
    .addNode('awaitReference', state => {
      if (validate(state) !== 'awaitReference' || state.reference !== null) throw new Error('Invalid graph wait.');
      const reference: unknown = interrupt(state.phase);
      return { reference: slug(reference, 'Decision reference') };
    })
    .addNode('execute', async state => {
      const target = validate(state);
      if (state.phase === 'verified' || state.phase === 'stopped' ||
          (target === 'awaitReference' && state.reference === null)) throw new Error('Invalid graph effect.');
      // The durable WorkRelay journal authorizes and deduplicates the effect.
      const phase = await context.step(state.phase, state.reference ?? undefined);
      node(phase);
      return { phase, reference: null };
    })
    .addConditionalEdges(START, validate, ['execute', 'awaitReference', END])
    .addConditionalEdges('execute', validate, ['execute', 'awaitReference', END])
    .addEdge('awaitReference', 'execute')
    .compile({ checkpointer });

  const saved = await checkpointer.get(config);
  const snapshot = async () => {
    const current = await graph.getState(config);
    // The very first checkpoint can contain only pending START input.
    if (Object.keys(current.values).length !== 0 || current.next.length !== 1 || current.next[0] !== START) {
      validate(current.values);
    }
    return current;
  };
  if (!saved) {
    await graph.invoke({ runId: thread, phase: context.initial, reference: null }, config);
  } else {
    const current = await snapshot();
    if (current.next.length && !current.tasks.some(task => task.interrupts.length)) {
      await graph.invoke(null, config);
    }
  }

  // A durable answer can predate creation of the corresponding graph wait.
  for (let round = 0; round < 32; round++) {
    const current = await snapshot();
    const interrupts = current.tasks.flatMap(task => task.interrupts);
    const phase: unknown = current.values.phase;
    if (!current.next.length && (phase === 'verified' || phase === 'stopped')) return phase;
    if (interrupts.length !== 1 || current.next.length !== 1 || current.next[0] !== 'awaitReference' ||
        node(phase) !== 'awaitReference') throw new Error('Graph failed to reach a terminal state or one approval wait.');
    const reference = context.reference();
    if (reference === null) return 'waiting';
    await graph.invoke(new Command({ resume: slug(reference, 'Decision reference') }), config);
  }
  throw new Error('Too many consecutive graph approval waits.');
};
