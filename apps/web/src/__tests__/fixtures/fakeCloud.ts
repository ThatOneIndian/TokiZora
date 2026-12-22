import type { CloudChange, CloudReceipt, CloudRecord } from '../../bridge';
import { CloudError, PAGE_SIZE, type CloudServer } from '../../cloud/syncRunner';

/** Behaves like `sync_push` and the two tables of the account sync migration, for one account. */
export class FakeCloud implements CloudServer {
  records = new Map<string, CloudRecord>();
  revision = 0;
  offline = false;
  /** Ids the server never takes. */
  refuses = new Set<string>();
  /** Runs once, before the next push is looked at: another device getting in between. */
  beforePush: (() => void) | null = null;
  calls = { pull: 0, push: 0 };
  private listeners = new Set<(revision?: number) => void>();

  async pull(cursor: number): Promise<CloudRecord[]> {
    this.calls.pull += 1;
    this.reach();
    return structuredClone(
      [...this.records.values()].filter((r) => r.revision > cursor).sort((a, b) => a.revision - b.revision).slice(0, PAGE_SIZE),
    );
  }

  async push(changes: CloudChange[]): Promise<CloudReceipt[]> {
    this.calls.push += 1;
    this.reach();
    const before = this.beforePush;
    this.beforePush = null;
    before?.();
    const taken: CloudReceipt[] = [];
    for (const { kind, id, baseRevision, body } of structuredClone(changes)) {
      const now = this.records.get(`${kind}/${id}`);
      const current = now?.body ? now.revision : 0;
      if (this.refuses.has(id) || (current !== baseRevision && !(body === null && current === 0))) {
        continue;
      }
      this.revision += 1;
      this.records.set(`${kind}/${id}`, { kind, id, revision: this.revision, body });
      taken.push({ kind, id, revision: this.revision });
    }
    this.listeners.forEach((tell) => tell(this.revision));
    return taken;
  }

  listen(_userId: string, onNews: (revision?: number) => void): () => void {
    this.listeners.add(onNews);
    return () => this.listeners.delete(onNews);
  }

  private reach(): void {
    if (this.offline) {
      throw new CloudError('offline', 'Failed to fetch');
    }
  }
}
