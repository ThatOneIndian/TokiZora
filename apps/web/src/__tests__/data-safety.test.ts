import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  SNAPSHOT_BACKUP_KEY_PREFIX,
  SNAPSHOT_STORAGE_KEY,
  createMemoryStorage,
  type CalendarItem,
  type StorageAdapter,
} from '../bridge';
import { createDemoSeed } from './fixtures/demoSeed';
import { buildRecoveryToast, RECOVERY_TOAST_VISIBLE_MS } from '../hooks/useTokizoraEngine';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const ANCHOR = '2026-12-07';

function syncedEvent(id: string): CalendarItem {
  return {
    id,
    kind: 'event',
    title: id,
    timeMode: { kind: 'fixedUtc', startUtc: '2026-12-08T09:00:00Z', endUtc: '2026-12-08T10:00:00Z' },
    syncState: 'clean',
  } as unknown as CalendarItem;
}

describe('saved-data safety (real WASM)', () => {
  const open: CoreBridge[] = [];
  afterEach(() => {
    while (open.length) open.pop()?.dispose();
  });

  async function boot(storage: StorageAdapter): Promise<CoreBridge> {
    const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
    open.push(b);
    return b;
  }

  it('a future-format snapshot (unknown layer role) is backed up verbatim, not replaced', async () => {
    const future = JSON.stringify({
      version: 1,
      items: [syncedEvent('real-1')],
      layers: [{ id: 'trip', name: 'Japan Trip', sharing: { ownerId: 'o', ownerDisplayName: 'O', myRole: 'superadmin', members: [] }, subscription: { showOnHome: true, muted: false } }],
    });
    const storage = createMemoryStorage({ [SNAPSHOT_STORAGE_KEY]: future });
    const b = await boot(storage);

    const recovery = b.getStartupRecovery();
    expect(recovery).not.toBeNull();
    expect(recovery!.persistenceEnabled).toBe(true);
    expect(recovery!.backupKey!.startsWith(SNAPSHOT_BACKUP_KEY_PREFIX)).toBe(true);
    expect(storage.getItem(recovery!.backupKey!)).toBe(future);
    expect(b.listItems()).toEqual([]);

    // After the user edits, the main key is rewritten but the backup survives.
    b.applyCommand({ kind: 'createItem', item: syncedEvent('new-1') } as never, 0);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).not.toBe(future);
    expect(storage.getItem(recovery!.backupKey!)).toBe(future);
  });

  it('if the backup cannot be written, the original is never overwritten this session', async () => {
    const original = '{"items":"unreadable"}';
    const inner = createMemoryStorage({ [SNAPSHOT_STORAGE_KEY]: original });
    const writes: string[] = [];
    const quotaFull: StorageAdapter = {
      getItem: (k) => inner.getItem(k),
      setItem: (k) => {
        writes.push(k);
        throw new Error('QuotaExceededError');
      },
      removeItem: (k) => inner.removeItem(k),
    };
    const b = await boot(quotaFull);

    const recovery = b.getStartupRecovery();
    expect(recovery).toEqual(expect.objectContaining({ backupKey: null, persistenceEnabled: false }));
    b.applyCommand({ kind: 'createItem', item: syncedEvent('kept-in-memory') } as never, 0);
    expect(b.listItems().map((i) => i.id)).toEqual(['kept-in-memory']);
    expect(writes.every((k) => k !== SNAPSHOT_STORAGE_KEY)).toBe(true);
    expect(inner.getItem(SNAPSHOT_STORAGE_KEY)).toBe(original);
  });

  it('first run with nothing saved still seeds the demo calendar and reports no recovery', async () => {
    const storage = createMemoryStorage();
    const b = await boot(storage);
    expect(b.getStartupRecovery()).toBeNull();
    expect(b.listItems().length).toBeGreaterThan(0);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).not.toBeNull();
  });

  it('pending sync survives a reload and flushes once due', async () => {
    const storage = createMemoryStorage();
    const first = await boot(storage);
    first.resetCalendar([syncedEvent('a')]);
    const moved = { ...first.getItem('a')!, title: 'renamed' };
    const res = first.applyCommand({ kind: 'updateItem', item: moved } as never, 1_000);
    expect(res.pendingSyncDeadlineMs).toBe(6_000);
    expect(first.pendingSyncCount()).toBe(1);
    first.dispose();
    open.length = 0;

    const second = await boot(storage);
    expect(second.getStartupRecovery()).toBeNull();
    expect(second.pendingSyncCount()).toBe(1);
    expect(second.nextSyncDeadlineMs()).toBe(6_000);
    expect(second.flushDueSync(5_000)).toEqual([]);
    const flushed = second.flushDueSync(6_500);
    expect(flushed.map((op) => [op.itemId, op.kind])).toEqual([['a', 'upsert']]);
    expect(second.pendingSyncCount()).toBe(0);

    // The flush itself is persisted, so a third load has nothing left to push.
    second.dispose();
    open.length = 0;
    const third = await boot(storage);
    expect(third.pendingSyncCount()).toBe(0);
  });

  it('recovery toast is a coral notice that stays up longer than a normal toast', () => {
    const t = buildRecoveryToast({ reason: 'x', backupKey: 'k', persistenceEnabled: true }, 1_000);
    expect(t.tone).toBe('error');
    expect(t.deadlineMs).toBe(1_000 + RECOVERY_TOAST_VISIBLE_MS);
    const unsaved = buildRecoveryToast({ reason: 'x', backupKey: null, persistenceEnabled: false }, 0);
    expect(unsaved.detail).toMatch(/won't be saved/);
  });
});
