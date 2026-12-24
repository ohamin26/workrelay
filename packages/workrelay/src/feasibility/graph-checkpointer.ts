import type { RunnableConfig } from '@langchain/core/runnables';
import {
  BaseCheckpointSaver, WRITES_IDX_MAP, compareWritesSortKeys, writesSortKey,
} from '@langchain/langgraph-checkpoint';
import type {
  Checkpoint, CheckpointListOptions, CheckpointMetadata, CheckpointTuple, PendingWrite,
} from '@langchain/langgraph-checkpoint';
import type { ProbeDirectory } from './probe-directory.js';

type Encoded = [type: string, base64: string];
type SavedCheckpoint = { id: string; parent?: string; value: Encoded; metadata: Encoded };
type SavedWrite = { checkpoint: string; channel: string; taskId: string; path: string; index: number; value: Encoded };

export const probeThread = 'workrelay-feasibility';
const checkpoints = 'graph-checkpoints.json';
const writes = 'graph-pending-writes.json';

function checkpointId(config: RunnableConfig): string | undefined {
  const { thread_id, checkpoint_ns, checkpoint_id } = config.configurable ?? {};
  if (thread_id !== probeThread || (checkpoint_ns !== undefined && checkpoint_ns !== '')) {
    throw new Error('This probe supports only its root thread.');
  }
  if (checkpoint_id !== undefined && typeof checkpoint_id !== 'string') {
    throw new Error('Invalid probe checkpoint ID.');
  }
  return checkpoint_id || undefined;
}

function configuration(id: string): RunnableConfig {
  return { configurable: { thread_id: probeThread, checkpoint_ns: '', checkpoint_id: id } };
}

// This feasibility checkpointer serves one thread in a private directory.
// Each read starts from disk so a new process can continue the same graph.
export class GraphCheckpointer extends BaseCheckpointSaver {
  constructor(private readonly directory: ProbeDirectory) { super(); }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const id = checkpointId(config);
    const records = this.directory.read<SavedCheckpoint[]>(checkpoints) ?? [];
    const record = id ? records.find((entry) => entry.id === id) : records.at(-1);
    return record && this.tuple(record);
  }

  async *list(config: RunnableConfig, options?: CheckpointListOptions): AsyncGenerator<CheckpointTuple> {
    const id = checkpointId(config);
    const before = options?.before && checkpointId(options.before);
    const records = this.directory.read<SavedCheckpoint[]>(checkpoints) ?? [];
    let remaining = options?.limit ?? Infinity;
    for (const record of records.reverse()) {
      if (remaining <= 0) return;
      if ((id && record.id !== id) || (before && record.id >= before)) continue;
      const tuple = await this.tuple(record);
      const metadata = tuple.metadata as Record<string, unknown>;
      if (Object.entries(options?.filter ?? {}).some(([key, value]) => metadata[key] !== value)) continue;
      remaining -= 1;
      yield tuple;
    }
  }

  async put(config: RunnableConfig, checkpoint: Checkpoint, metadata: CheckpointMetadata): Promise<RunnableConfig> {
    const parent = checkpointId(config);
    const value = await this.encode(checkpoint);
    const encodedMetadata = await this.encode(metadata);
    const records = this.directory.read<SavedCheckpoint[]>(checkpoints) ?? [];
    if (records.length === 0) await this.directory.beforeFirstSave();
    const record = { id: checkpoint.id, parent, value, metadata: encodedMetadata };
    this.directory.write(checkpoints, [...records.filter((entry) => entry.id !== record.id), record]);
    return configuration(record.id);
  }

  async putWrites(config: RunnableConfig, pending: PendingWrite[], taskId: string, path = ''): Promise<void> {
    const checkpoint = checkpointId(config);
    if (!checkpoint) throw new Error('Missing checkpoint ID for pending writes.');
    const additions = await Promise.all(pending.map(async ([channel, value], position) => ({
      checkpoint, channel, taskId, path, index: WRITES_IDX_MAP[channel] ?? position, value: await this.encode(value),
    })));
    const existing = this.directory.read<SavedWrite[]>(writes) ?? [];
    for (const write of additions) {
      const index = existing.findIndex((entry) => entry.checkpoint === checkpoint &&
        entry.taskId === taskId && entry.index === write.index);
      if (index === -1) existing.push(write);
      else if (write.index < 0) existing[index] = write;
    }
    this.directory.write(writes, existing);
  }

  async deleteThread(threadId: string): Promise<void> {
    if (threadId !== probeThread) return;
    this.directory.delete(checkpoints);
    this.directory.delete(writes);
  }

  private async tuple(record: SavedCheckpoint): Promise<CheckpointTuple> {
    const pending = (this.directory.read<SavedWrite[]>(writes) ?? [])
      .filter((entry) => entry.checkpoint === record.id)
      .sort((left, right) => compareWritesSortKeys(
        writesSortKey(left.path, left.taskId, left.index),
        writesSortKey(right.path, right.taskId, right.index),
      ));
    return {
      config: configuration(record.id),
      checkpoint: await this.decode<Checkpoint>(record.value),
      metadata: await this.decode<CheckpointMetadata>(record.metadata),
      parentConfig: record.parent ? configuration(record.parent) : undefined,
      pendingWrites: await Promise.all(pending.map(async (entry) =>
        [entry.taskId, entry.channel, await this.decode(entry.value)])),
    };
  }

  private async encode(value: unknown): Promise<Encoded> {
    const [type, bytes] = await this.serde.dumpsTyped(value);
    return [type, Buffer.from(bytes).toString('base64')];
  }

  private async decode<T = unknown>([type, base64]: Encoded): Promise<T> {
    return await this.serde.loadsTyped(type, Buffer.from(base64, 'base64')) as T;
  }
}
