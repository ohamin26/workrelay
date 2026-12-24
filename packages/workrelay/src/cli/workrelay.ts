import { handoff, finish } from '../github/handoff.js';
import { merge } from '../github/merge.js';
import { intake } from '../core/intake.js';
import { request, RequestUnavailable } from '../core/request.js';
import { destination } from '../core/destination.js';
import { route } from '../core/route.js';
import { verify } from '../core/verification.js';
import { feedback } from '../core/feedback.js';
import { status } from '../core/status.js';
import { checkpoint } from '../core/checkpoint.js';
import { manage } from '../core/manage.js';
import { InvalidInput, RecordError } from '../storage/files.js';
import { supervise } from '../supervisor/cli.js';
import { witnessMain } from '../providers/witness.js';

const commands = { intake, request, destination, route, verify, checkpoint, manage, feedback, status };
const failures: Record<keyof typeof commands, string> = {
  intake: 'Cannot process local intake options or inputs.',
  request: 'Cannot safely process local request data.',
  destination: 'Cannot safely process the private destination.',
  route: 'Cannot prepare the private execution binding.',
  verify: 'Cannot process the private verification data.',
  checkpoint: 'Cannot safely process the private task checkpoint.',
  feedback: 'Cannot safely process the private feedback records.',
  status: 'Cannot safely inspect the private workflow records.',
  manage: 'Cannot safely process the private management inputs.',
};

async function main([name, ...args]: string[]) {
  if (name === '__witness') {
    try { await witnessMain(args); return 0; }
    catch { return 1; }
  }
  if (name === 'supervise' || name === 'handoff' || name === 'finish' || name === 'merge') {
    const result = await ({ supervise, handoff, finish, merge })[name](args);
    process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    return result.code;
  }
  if (!name || !Object.hasOwn(commands, name)) {
    process.stderr.write('Usage: node workrelay.cjs <' + [...Object.keys(commands), 'supervise', 'handoff', 'finish', 'merge'].join('|') + '> ...\n');
    return 64;
  }
  const command = name as keyof typeof commands;
  try {
    process.stdout.write(await commands[command](args));
    return 0;
  } catch (error) {
    if (error instanceof RequestUnavailable) {
      process.stdout.write(error.stdout);
      return error.status;
    }
    const known = error instanceof InvalidInput || error instanceof RecordError;
    process.stderr.write('Error: ' + (known ? error.message : failures[command]) + '\n');
    return error instanceof InvalidInput ? 64 : error instanceof RecordError ? 73 : 74;
  }
}

void main(process.argv.slice(2)).then(code => { process.exitCode = code; });
