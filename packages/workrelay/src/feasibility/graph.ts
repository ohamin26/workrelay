import { Annotation, Command, END, START, StateGraph, interrupt } from '@langchain/langgraph';
import { GraphCheckpointer, probeThread } from './graph-checkpointer.js';
import { runProbe } from './probe-directory.js';
import type { ProbeState } from './probe-directory.js';

const state = Annotation.Root({ state: Annotation<ProbeState>() });
const resumeInput = 'feasibility-resume';

void runProbe(async (directory, action) => {
  const checkpointer = new GraphCheckpointer(directory);
  const graph = new StateGraph(state)
    .addNode('awaitInput', () => {
      const response: unknown = interrupt('resume the feasibility probe');
      if (response !== resumeInput) throw new Error('Invalid probe response.');
      return {};
    })
    .addNode('complete', async () => {
      await directory.effect('complete');
      return { state: 'complete' as const };
    })
    .addEdge(START, 'awaitInput')
    .addEdge('awaitInput', 'complete')
    .addEdge('complete', END)
    .compile({ checkpointer });
  const config = { configurable: { thread_id: probeThread }, durability: 'sync' as const };
  if (!(await checkpointer.get(config))) await graph.invoke({ state: 'waiting' }, config);

  let current = await graph.getState(config);
  if (action === 'resume' && current.next.length) {
    if (!current.tasks.some((task) => task.interrupts.length)) {
      await graph.invoke(null, config);
      current = await graph.getState(config);
    }
    if (current.tasks.some((task) => task.interrupts.length)) {
      await graph.invoke(new Command({ resume: resumeInput }), config);
      current = await graph.getState(config);
    }
  }

  if (current.values.state === 'waiting' && current.tasks.some((task) => task.interrupts.length)) return 'waiting';
  if (current.values.state !== 'complete' || current.next.length) throw new Error('Invalid probe checkpoint.');
  await directory.effect('complete', false);
  return 'complete';
});
