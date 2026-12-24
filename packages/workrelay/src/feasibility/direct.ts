import { runProbe } from './probe-directory.js';
import type { ProbeState } from './probe-directory.js';

void runProbe(async (directory, action) => {
  const checkpoint = 'direct-checkpoint.json';
  let current = directory.read<ProbeState>(checkpoint);
  if (current === undefined) {
    await directory.beforeFirstSave();
    current = 'waiting';
    directory.write(checkpoint, current);
  }
  if (current !== 'waiting' && current !== 'complete') throw new Error('Invalid probe checkpoint.');
  if (current === 'complete') await directory.effect('complete', false);
  if (action === 'start' || current === 'complete') return current;
  await directory.effect('complete');
  directory.write(checkpoint, 'complete');
  return 'complete';
});
