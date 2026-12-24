import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fsyncSync, linkSync, lstatSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export type ProbeState = 'waiting' | 'complete';
export type ProbeAction = 'start' | 'resume';
type Effect = 'dispatch' | 'complete';

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export class ProbeDirectory {
  constructor(private readonly directory: string) {
    const info = lstatSync(directory);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()) {
      throw new Error('Choose an existing private probe directory owned by this user.');
    }
  }

  read<T>(name: string): T | undefined {
    let descriptor: number;
    try {
      descriptor = openSync(join(this.directory, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
    try {
      return JSON.parse(readFileSync(descriptor, 'utf8')) as T;
    } finally {
      closeSync(descriptor);
    }
  }

  write(name: string, value: unknown, exclusive = false): boolean {
    const destination = join(this.directory, name);
    const temporary = join(this.directory, `.probe-${randomUUID()}`);
    const descriptor = openSync(temporary, 'wx', 0o600);
    try {
      try {
        writeFileSync(descriptor, `${JSON.stringify(value)}\n`);
        fsyncSync(descriptor);
      } finally {
        closeSync(descriptor);
      }
      if (exclusive) linkSync(temporary, destination);
      else renameSync(temporary, destination);
      this.syncDirectory();
      return true;
    } catch (error) {
      if (exclusive && error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
      throw error;
    } finally {
      try {
        unlinkSync(temporary);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
  }

  delete(name: string): void {
    try {
      unlinkSync(join(this.directory, name));
      this.syncDirectory();
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  async effect(effect: Effect, mayStart = true): Promise<void> {
    const intent = `${effect}-intent.json`;
    const receipt = `${effect}-receipt.json`;
    const previous = this.read<{ effect: Effect }>(intent);
    if (previous === undefined && mayStart && this.write(intent, { effect }, true)) {
      if (process.env.WORKRELAY_PROBE_PAUSE_AFTER_DISPATCH_INTENT === '1' && effect === 'dispatch') {
        await this.pause('dispatch-intent');
      }
      // The receipt represents an independently observable mock external effect.
      // Exclusive creation detects a duplicate dispatch even if it would look identical.
      if (!this.write(receipt, { effect }, true)) throw new Error(`Duplicate probe effect: ${effect}.`);
      return;
    }
    if (this.read<{ effect: Effect }>(intent)?.effect !== effect) throw new Error(`Missing probe intent: ${effect}.`);
    if (this.read<{ effect: Effect }>(receipt)?.effect !== effect) {
      throw new Error(`Probe effect is unconfirmed: ${effect}. No repeat was sent.`);
    }
  }

  async beforeFirstSave(): Promise<void> {
    if (process.env.WORKRELAY_PROBE_PAUSE_AT_FIRST_SAVE === '1') await this.pause('first-save');
  }

  private async pause(point: string): Promise<never> {
    this.write(`${point}-entered.json`, { point });
    await delay(120_000);
    throw new Error(`Probe interruption point timed out: ${point}.`);
  }

  private syncDirectory(): void {
    const descriptor = openSync(this.directory, 'r');
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  }
}

export async function runProbe(
  probe: (directory: ProbeDirectory, action: ProbeAction) => Promise<ProbeState>,
): Promise<void> {
  try {
    const [, , action, directory, ...extra] = process.argv;
    if ((action !== 'start' && action !== 'resume') || !directory || extra.length) {
      throw new Error('Usage: node workrelay.cjs start|resume <private-dir>');
    }
    const records = new ProbeDirectory(directory);
    await records.effect('dispatch', action === 'start');
    console.log(JSON.stringify({ state: await probe(records, action) }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Probe execution failed.');
    process.exitCode = 1;
  }
}
