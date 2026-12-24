import { join } from 'node:path';
import {
  boundedUtf8, InvalidInput, line, readPrivate, readRegular, RecordError, savePrivate, sha256,
} from '../storage/files.js';
import { intakeSnapshot, REQUEST_LIMIT, type Intake } from './intake.js';

const usage = [
  'Usage: node workrelay.cjs request retain --intake RECEIPT.json (--chat | --file PATH)',
  '       node workrelay.cjs request recover --intake RECEIPT.json',
  '',
  'Retain only an authorized, non-sensitive request. Recover checks the',
  'private TASK.request.txt beside the receipt without printing its contents.',
  '',
].join('\n');

export class RequestUnavailable extends Error {
  readonly status = 1;
  readonly stdout: string;

  constructor(status: 'mismatch' | 'unavailable') {
    super(status);
    this.stdout = line({ status });
  }
}

export function matches(intake: Intake, text: string): boolean {
  return sha256(text) === intake.source.sha256;
}

function retain(intake: Intake, name: string, source: string[]): string {
  let text: string;
  if (source.length === 1 && source[0] === '--chat' && intake.source.type === 'chat') {
    text = boundedUtf8(0, REQUEST_LIMIT, 'Chat request');
  } else if (source.length === 2 && source[0] === '--file' && intake.source.type === 'file') {
    text = readRegular(source[1]!, REQUEST_LIMIT, 'File request');
  } else {
    throw new InvalidInput('Supply the same request source as the intake.');
  }
  if (!matches(intake, text)) throw new RequestUnavailable('mismatch');
  try {
    savePrivate(intake.records, name, text);
  } catch (error) {
    if (error instanceof RecordError) {
      throw new RecordError('Cannot create private request. Existing records are never overwritten.');
    }
    throw error;
  }
  return line({ status: 'retained' });
}

export function request(args: string[]): string {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return usage;
  const [operation, flag, path, ...source] = args;
  if (flag !== '--intake' || path === undefined ||
      (operation !== 'retain' && (operation !== 'recover' || source.length))) {
    throw new InvalidInput('Invalid request options. Use --help for usage.');
  }
  const intake = intakeSnapshot(path);
  const name = intake.task + '.request.txt';
  if (operation === 'retain') return retain(intake, name, source);

  let saved: string;
  try {
    saved = readPrivate(join(intake.records, name), 'Saved request', REQUEST_LIMIT);
  } catch (error) {
    if (error instanceof InvalidInput) throw new RequestUnavailable('unavailable');
    throw error;
  }
  if (!matches(intake, saved)) throw new RequestUnavailable('mismatch');
  return line({ status: 'matched' });
}
