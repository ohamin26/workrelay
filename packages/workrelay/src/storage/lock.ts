import { closeSync, constants, fstatSync, lstatSync, openSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { join, resolve } from 'node:path';
import { geteuid } from 'node:process';

const { tryExclusiveLock } = require(join(__dirname, 'flock.node')) as {
  tryExclusiveLock(fd: number): boolean;
};

class LockError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function ownedDirectory(stat: BigIntStats, owner: bigint): boolean {
  return stat.isDirectory() && stat.uid === owner && (stat.mode & 0o022n) === 0n;
}

function privateLock(stat: BigIntStats, owner: bigint): boolean {
  return stat.isFile() && stat.uid === owner && (stat.mode & 0o777n) === 0o600n && stat.nlink === 1n;
}

function sameInode(first: BigIntStats, second: BigIntStats): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

async function withLock<T>(
  recordsDir: string,
  task: string,
  kind: 'handoff' | 'supervisor',
  action: () => T | PromiseLike<T>,
): Promise<T> {
  if (typeof task !== 'string' || task.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task)) {
    throw new LockError('ERR_WORKRELAY_LOCK_UNSAFE', 'Expected a lowercase task slug of at most 64 characters.');
  }
  if (!geteuid || !constants.O_NOFOLLOW || !constants.O_NONBLOCK) {
    throw new LockError('ERR_WORKRELAY_LOCK_UNSAFE', 'Required POSIX file locking is unavailable.');
  }

  const owner = BigInt(geteuid());
  const directory = resolve(recordsDir);
  const originalDirectory = lstatSync(directory, { bigint: true });
  if (!ownedDirectory(originalDirectory, owner)) {
    throw new LockError('ERR_WORKRELAY_LOCK_UNSAFE', 'Records directory must be user-owned and not writable by others.');
  }

  const filename = join(directory, `${task}.${kind}.lock`);
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const fd = openSync(filename, flags, 0o600);
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!privateLock(opened, owner)) {
      throw new LockError('ERR_WORKRELAY_LOCK_UNSAFE', 'Lock must be a user-owned regular file with one link and mode 0600.');
    }
    if (!tryExclusiveLock(fd)) {
      throw new LockError('ERR_WORKRELAY_LOCK_BUSY', 'Another process holds this WorkRelay lock.');
    }
    const named = lstatSync(filename, { bigint: true });
    const currentDirectory = lstatSync(directory, { bigint: true });
    if (!privateLock(named, owner) || !sameInode(opened, named) ||
        !ownedDirectory(currentDirectory, owner) || !sameInode(originalDirectory, currentDirectory)) {
      throw new LockError('ERR_WORKRELAY_LOCK_CHANGED', 'WorkRelay lock or records directory changed while opening.');
    }

    return await action();
  } finally {
    closeSync(fd);
  }
}

export function withTaskLock<T>(recordsDir: string, task: string, action: () => T | PromiseLike<T>): Promise<T> {
  return withLock(recordsDir, task, 'handoff', action);
}

export function withSupervisorLock<T>(recordsDir: string, task: string, action: () => T | PromiseLike<T>): Promise<T> {
  return withLock(recordsDir, task, 'supervisor', action);
}
