import type { AskMethod, AskRequest, CloudChange, CloudReceipt, CloudRecord, EngineAnswers } from '../bridge';

/** What the sync needs from a server. Only `supabase.ts` knows which one it is. */
export interface CloudServer {
  /** Records above `cursor`, lowest revision first, at most `PAGE_SIZE`. */
  pull(cursor: number): Promise<CloudRecord[]>;
  /** Answers with the changes it took. */
  push(changes: CloudChange[]): Promise<CloudReceipt[]>;
  /** Calls back when the account changed (with its revision, if known). Returns how to stop. */
  listen(userId: string, onNews: (revision?: number) => void): () => void;
}

export type CloudErrorKind = 'offline' | 'server';

export class CloudError extends Error {
  constructor(
    readonly kind: CloudErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

export interface SyncState {
  phase: 'idle' | 'syncing' | CloudErrorKind;
  /** When this device last had everything. */
  syncedAtMs: number | null;
}

export const PAGE_SIZE = 500;
/** Pull and push again after another device got in between. More means something is wrong. */
const MAX_ROUNDS = 8;
const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 300_000;

export interface SyncRunnerOptions {
  userId: string;
  server: CloudServer;
  ask: <M extends AskMethod>(request: AskRequest<M>) => Promise<EngineAnswers[M]>;
  onState: (state: SyncState) => void;
  /** The calendar is different now. */
  onChanged: () => void;
  /** Items were changed here and elsewhere at once. */
  onConflicts: (itemIds: string[]) => void;
  now?: () => number;
}

/**
 * Carries records between the engine and the server (docs/SYNC.md section 11). The engine decides what
 * to send and how to merge; this only runs the round trips, one at a time, and tries again later.
 */
export class SyncRunner {
  private state: SyncState = { phase: 'idle', syncedAtMs: null };
  private running: Promise<void> | null = null;
  private again: 'edited' | 'sync' | null = null;
  private stopped = false;
  private failures = 0;
  private cursor = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopListening: (() => void) | null = null;

  constructor(private readonly options: SyncRunnerOptions) {}

  start(): void {
    this.stopListening = this.options.server.listen(this.options.userId, (revision) => {
      // Our own push is news too; it was counted already.
      if (revision === undefined || revision > this.cursor) {
        void this.sync();
      }
    });
    void this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.stopListening?.();
    this.clearTimer();
  }

  /** Something may have been edited here: syncs once the edit can no longer be undone by the toast. */
  async edited(): Promise<void> {
    if (this.stopped) {
      return;
    }
    if (this.running) {
      this.again ??= 'edited';
      return;
    }
    const push = await this.options.ask({ method: 'cloudPush' }).catch(() => null);
    if (push?.notBeforeMs) {
      this.later(push.notBeforeMs - this.now());
    } else if (push?.changes.length && this.failures === 0) {
      await this.sync();
    }
  }

  /** Fetches and sends everything. Asked for while running, it runs once more afterwards. */
  sync(): Promise<void> {
    if (this.stopped) {
      return Promise.resolve();
    }
    if (this.running) {
      this.again = 'sync';
      return this.running;
    }
    this.clearTimer();
    this.running = this.run().finally(() => {
      this.running = null;
      const { again } = this;
      this.again = null;
      // After a failure the next try is already planned.
      if (again && this.failures === 0) {
        void (again === 'sync' ? this.sync() : this.edited());
      }
    });
    return this.running;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private later(ms: number): void {
    this.clearTimer();
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.sync(), Math.max(0, ms) + 25);
    }
  }

  private tell(patch: Partial<SyncState>): void {
    this.state = { ...this.state, ...patch };
    if (!this.stopped) {
      this.options.onState(this.state);
    }
  }

  private async run(): Promise<void> {
    this.tell({ phase: 'syncing' });
    try {
      await this.roundTrips();
      this.failures = 0;
      this.tell({ phase: 'idle', syncedAtMs: this.now() });
    } catch (err) {
      const kind = err instanceof CloudError ? err.kind : 'server';
      this.failures += 1;
      this.tell({ phase: kind });
      this.later(Math.min(RETRY_FIRST_MS * 2 ** (this.failures - 1), RETRY_MAX_MS));
    }
  }

  private async roundTrips(): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS && !this.stopped; round += 1) {
      const pulled = await this.pull();
      if (await this.push()) {
        return;
      }
      if (round > 0 && !pulled) {
        break;
      }
    }
    if (!this.stopped) {
      throw new CloudError('server', 'the server refused some changes');
    }
  }

  /** True when something new came. */
  private async pull(): Promise<boolean> {
    const { ask, server, onChanged, onConflicts } = this.options;
    this.cursor = (await ask({ method: 'cloudStatus' })).cursor;
    let any = false;
    while (!this.stopped) {
      const records = await server.pull(this.cursor);
      if (records.length === 0 || this.stopped) {
        break;
      }
      any = true;
      const cursor = records[records.length - 1].revision;
      const applied = await ask({ method: 'cloudApply', records, cursor });
      this.cursor = cursor;
      if (applied.changed) {
        onChanged();
      }
      if (applied.conflictIds.length > 0) {
        onConflicts(applied.conflictIds);
      }
      if (records.length < PAGE_SIZE) {
        break;
      }
    }
    return any;
  }

  /** False when the server refused something: it has newer records. */
  private async push(): Promise<boolean> {
    const { ask, server } = this.options;
    while (!this.stopped) {
      const push = await ask({ method: 'cloudPush' });
      if (push.notBeforeMs) {
        this.later(push.notBeforeMs - this.now());
        return true;
      }
      if (push.changes.length === 0) {
        return true;
      }
      const taken = await server.push(push.changes);
      if (this.stopped) {
        return true;
      }
      await ask({ method: 'cloudPushed', sent: push.changes, taken });
      await this.skipOwn(taken);
      if (taken.length === 0 || (!push.hasMore && taken.length < push.changes.length)) {
        return false;
      }
    }
    return true;
  }

  /** Nobody else wrote in between, so there is no need to fetch our own records back. */
  private async skipOwn(taken: CloudReceipt[]): Promise<void> {
    const revisions = taken.map((r) => r.revision).sort((a, b) => a - b);
    if (revisions.length > 0 && revisions.every((revision, i) => revision === this.cursor + i + 1)) {
      const cursor = this.cursor + revisions.length;
      await this.options.ask({ method: 'cloudApply', records: [], cursor });
      this.cursor = cursor;
    }
  }
}
