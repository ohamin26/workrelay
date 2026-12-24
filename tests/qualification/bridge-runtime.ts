import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { line } from '../../packages/workrelay/src/storage/files.js';
import { features } from '../../packages/workrelay/src/supervisor/context.js';
import { run } from '../../packages/workrelay/src/supervisor/run.js';
import { closeHostSession, hostSession, prepareVerification } from './bridge-host.js';

async function main() {
  const [base, mode, guidance, ...flags] = process.argv.slice(2);
  if (!base || mode !== '--managed' || guidance === undefined || flags.length > 1 ||
      flags.some(flag => flag !== '--verify-first' && flag !== '--live-verification')) throw new Error('Invalid bridge options.');
  const directory = realpathSync(base);
  const verifyFirst = flags.includes('--verify-first');
  const live = flags.includes('--live-verification');
  hostSession(!verifyFirst);
  if (verifyFirst) await prepareVerification(false);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGTERM', cancel);
  process.once('SIGINT', cancel);
  try {
    const data = await run({
      intake: join(directory, 'records/sample.intake.json'), request: join(directory, 'work/request.txt'),
      validator: realpathSync(process.argv[1]!), provider: 'codex', access: 'allowed', timeout: 90,
      live: live ? 'on' : 'off', verifyFirst, guidance: features(guidance), resume: false,
    }, controller.signal, () => {});
    process.stdout.write(line({ op: 'end', data }));
    process.exitCode = data.state === 'verified' ? 0 : 1;
  } finally {
    process.off('SIGTERM', cancel);
    process.off('SIGINT', cancel);
  }
}

void main().catch(() => {
  process.stderr.write('Cannot run the TypeScript qualification bridge.\n');
  process.exitCode = 1;
}).finally(closeHostSession);
