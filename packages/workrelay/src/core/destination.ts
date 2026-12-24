import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  InvalidInput, json, line, now, object, readPrivate, recordedTime, savePrivate, sha256, withTask,
} from '../storage/files.js';
import { intakeSnapshot, validateDestination, type Destination, type Intake } from './intake.js';

const usage = [
  'Usage: node workrelay.cjs destination show --intake RECEIPT.json',
  '       node workrelay.cjs destination confirm --intake RECEIPT.json --target OWNER/REPO --base BRANCH',
  '',
  "Confirm a user's explicit first choice only. Show output is private.",
  'Neither command contacts GitHub or grants publication or merge authority.',
  '',
].join('\n');

function filename(intake: Intake, content: string): string {
  return intake.task + '.destination@' + sha256(content) + '.json';
}

export function resolveDestination(intake: Intake): Destination | null {
  const prefix = intake.task + '.destination@';
  const names = readdirSync(intake.records).filter(name => name.startsWith(prefix));
  if (names.length === 0) return intake.destination;
  if (intake.destination || names.length !== 1) {
    throw new InvalidInput('Conflicting submission destinations. Inspect the original intake and confirmation.');
  }

  const name = names[0]!;
  const raw = readPrivate(join(intake.records, name), 'Destination confirmation');
  const event = object(json(raw, 'Destination confirmation'),
    ['schemaVersion', 'task', 'intakeSha256', 'confirmedAt', 'destination'], 'Destination confirmation');
  if (name !== filename(intake, raw) || event.schemaVersion !== 1 ||
      event.task !== intake.task || event.intakeSha256 !== intake.sha256 || recordedTime(event.confirmedAt) === null) {
    throw new InvalidInput('Destination confirmation does not match the original intake.');
  }
  const choice = object(event.destination, ['target', 'base'], 'Confirmed destination');
  return validateDestination(choice.target, choice.base, 'Confirmed destination');
}

async function confirmDestination(intake: Intake, choice: Destination): Promise<void> {
  await withTask(intake, () => {
    if (resolveDestination(intake)) throw new InvalidInput('A destination is already selected. Inspect it with show.');
    const raw = line({
      schemaVersion: 1,
      task: intake.task,
      intakeSha256: intake.sha256,
      confirmedAt: now(),
      destination: choice,
    });
    savePrivate(intake.records, filename(intake, raw), raw);
  });
}

export async function destination(args: string[]): Promise<string> {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return usage;
  const [command, flag, receipt, targetFlag, target, baseFlag, base] = args;
  const confirm = command === 'confirm' && args.length === 7 && targetFlag === '--target' && baseFlag === '--base';
  if (flag !== '--intake' || receipt === undefined || (!confirm && (command !== 'show' || args.length !== 3))) {
    throw new InvalidInput('Invalid destination options. Use --help for usage.');
  }
  const intake = intakeSnapshot(receipt);
  if (confirm) {
    await confirmDestination(intake, validateDestination(target, base, 'Explicit destination'));
    return line({ publicationAuthority: 'not_granted', status: 'confirmed' });
  }
  const choice = resolveDestination(intake);
  return line({
    publicationAuthority: 'not_granted',
    source: intake.destination ? 'intake' : choice ? 'confirmation' : 'unselected',
    intakeSha256: intake.sha256,
    destination: choice,
  });
}
