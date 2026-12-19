import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BEFORE_RESTORE_STORAGE_KEY,
  CoreBridge,
  SNAPSHOT_STORAGE_KEY,
  TauriCoreTransport,
  createMemoryStorage,
  normalizeTauriError,
  type StorageAdapter,
} from '../bridge';
import { createSafeBrowserStorage } from '../bridge/preferences';
import { createDemoSeed } from './fixtures/demoSeed';
import { describeEngineError } from '../utils/engineErrors';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
/** The file the core's own tests use: every field of every stored type. */
const FULL = readFileSync(resolve(__dirname, 'fixtures/backup-full.json'), 'utf8');
const FIXTURE = JSON.parse(FULL) as Record<string, unknown>;
const NOW = 1_797_154_200_000; // 2026-12-13 18:30 in Tokyo
const TZ = 'Asia/Tokyo';

describe('backup and restore (real WASM)', () => {
  const open: CoreBridge[] = [];
  afterEach(() => {
    while (open.length) open.pop()?.dispose();
  });

  async function boot(storage: StorageAdapter = createMemoryStorage()): Promise<CoreBridge> {
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed('2026-12-07') });
    open.push(bridge);
    return bridge;
  }

  async function restoredFixture(): Promise<{ bridge: CoreBridge; storage: StorageAdapter }> {
    const storage = createMemoryStorage();
    const bridge = await boot(storage);
    bridge.restoreBackup(FULL, TZ, NOW);
    return { bridge, storage };
  }

  it('a file made by another app restores with every field and exports identically', async () => {
    const { bridge, storage } = await restoredFixture();
    expect(JSON.parse(bridge.exportSnapshotJson())).toEqual(FIXTURE);
    expect(JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!)).toEqual(FIXTURE);

    const copy = bridge.exportBackup(TZ, NOW);
    expect(copy.fileName).toBe('Tokizora 2026-12-13 1830.json');
    const other = await boot();
    other.restoreBackup(copy.text, TZ, NOW);
    expect(JSON.parse(other.exportSnapshotJson())).toEqual(FIXTURE);
    expect(other.canUndo()).toBe(false);
  });

  it('says what is inside before anything is replaced', async () => {
    const bridge = await boot();
    const before = bridge.exportSnapshotJson();
    expect(bridge.inspectBackup(FULL, TZ)).toEqual({
      createdMs: null,
      eventCount: 2,
      taskCount: 1,
      calendarCount: 2,
      firstDate: '2026-12-15',
      lastDate: '2027-04-10',
    });
    expect(bridge.exportSnapshotJson()).toBe(before);
  });

  it('keeps what it replaces first, and can bring it back', async () => {
    const storage = createMemoryStorage();
    const bridge = await boot(storage);
    const seeded = JSON.parse(bridge.exportSnapshotJson());
    expect(bridge.replacedBackup()).toBeNull();

    const restored = bridge.restoreBackup(FULL, TZ, NOW);
    expect(restored.replaced?.summary.eventCount).toBeGreaterThan(0);
    expect(storage.getItem(BEFORE_RESTORE_STORAGE_KEY)).toBe(restored.replaced?.text);
    const kept = bridge.replacedBackup();
    expect(kept?.createdMs).toBe(NOW);

    bridge.restoreBackup(kept!.text, TZ, NOW + 1000);
    expect(JSON.parse(bridge.exportSnapshotJson())).toEqual(seeded);
    // And the fixture is what it kept this time.
    expect(JSON.parse(bridge.replacedBackup()!.text).snapshot).toEqual(FIXTURE);
  });

  it('leaves an older kept copy alone when there was nothing to replace', async () => {
    const storage = createMemoryStorage();
    const bridge = await boot(storage);
    const empty = (await boot(createMemoryStorage({ [SNAPSHOT_STORAGE_KEY]: '{"version":1,"items":[]}' }))).exportBackup(TZ, NOW);
    bridge.restoreBackup(empty.text, TZ, NOW); // keeps the seeded calendar
    const kept = storage.getItem(BEFORE_RESTORE_STORAGE_KEY);
    expect(kept).not.toBeNull();
    expect(bridge.listItems()).toEqual([]);

    expect(bridge.restoreBackup(FULL, TZ, NOW + 1).replaced).toBeNull();
    expect(storage.getItem(BEFORE_RESTORE_STORAGE_KEY)).toBe(kept);
  });

  it('a damaged file changes nothing: engine, undo and storage', async () => {
    const storage = createMemoryStorage();
    const bridge = await boot(storage);
    bridge.applyCommand({ kind: 'setPreferences', preferences: { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'origin' } } as never, NOW);
    const before = { json: bridge.exportSnapshotJson(), saved: storage.getItem(SNAPSHOT_STORAGE_KEY) };
    for (const text of ['', 'BEGIN:VCALENDAR', '{}', '{"format":"tokizora-backup","version":2,"snapshot":{"items":[]}}']) {
      expect(() => bridge.restoreBackup(text, TZ, NOW)).toThrowError();
      try {
        bridge.restoreBackup(text, TZ, NOW);
      } catch (error) {
        expect((error as { kind: string }).kind).toBe('invalidBackup');
        expect(describeEngineError(error).detail).toMatch(/^[A-Z]/);
      }
    }
    expect(bridge.exportSnapshotJson()).toBe(before.json);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toBe(before.saved);
    expect(storage.getItem(BEFORE_RESTORE_STORAGE_KEY)).toBeNull();
    expect(bridge.canUndo()).toBe(true);
  });
});

describe('a refused write (real WASM)', () => {
  const open: CoreBridge[] = [];
  afterEach(() => {
    while (open.length) open.pop()?.dispose();
  });

  /** A calendar that already has something in it, opened on an adapter that can then start refusing. */
  async function withBrowser(refuse: { keys: string[]; silently: boolean }) {
    const inner = createMemoryStorage();
    const state = { refuse: false };
    const lastSilent = new Set<string>();
    const storage: StorageAdapter = {
      getItem: (key) => inner.getItem(key),
      removeItem: (key) => inner.removeItem(key),
      setItem(key, value) {
        if (state.refuse && refuse.keys.includes(key)) {
          if (!refuse.silently) throw new Error('QuotaExceededError');
          // Like createSafeBrowserStorage: reads see it, but only memory has it.
          lastSilent.add(key);
        } else {
          lastSilent.delete(key);
        }
        inner.setItem(key, value);
      },
      persisted: (key) => !lastSilent.has(key),
    };
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed('2026-12-07') });
    open.push(bridge);
    bridge.applyCommand({ kind: 'setPreferences', preferences: { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'origin' } } as never, NOW);
    return { bridge, inner, state };
  }

  it.each([
    ['the kept copy, refused', BEFORE_RESTORE_STORAGE_KEY, false],
    ['the new calendar, refused', SNAPSHOT_STORAGE_KEY, false],
    ['the kept copy, only memory took it', BEFORE_RESTORE_STORAGE_KEY, true],
    ['the new calendar, only memory took it', SNAPSHOT_STORAGE_KEY, true],
  ])('%s: nothing changes and undo is kept', async (_label, key, silently) => {
    const { bridge, inner, state } = await withBrowser({ keys: [key], silently });
    const before = { json: bridge.exportSnapshotJson(), saved: inner.getItem(SNAPSHOT_STORAGE_KEY) };
    inner.setItem(BEFORE_RESTORE_STORAGE_KEY, 'earlier kept copy');
    state.refuse = true;

    expect(() => bridge.restoreBackup(FULL, TZ, NOW)).toThrowError(/nothing was changed/);

    expect(bridge.exportSnapshotJson()).toBe(before.json);
    expect(inner.getItem(SNAPSHOT_STORAGE_KEY)).toBe(before.saved);
    expect(inner.getItem(BEFORE_RESTORE_STORAGE_KEY)).toBe('earlier kept copy');
    expect(bridge.canUndo()).toBe(true);
    // The calendar still works, and a later restore goes through once the browser takes writes.
    state.refuse = false;
    bridge.restoreBackup(FULL, TZ, NOW);
    expect(JSON.parse(bridge.exportSnapshotJson())).toEqual(FIXTURE);
  });

  it('puts back a missing kept copy by removing the one that failed to land', async () => {
    const { bridge, inner, state } = await withBrowser({ keys: [SNAPSHOT_STORAGE_KEY], silently: false });
    state.refuse = true;
    expect(() => bridge.restoreBackup(FULL, TZ, NOW)).toThrowError();
    expect(inner.getItem(BEFORE_RESTORE_STORAGE_KEY)).toBeNull();
  });

  it('the real browser adapter reports a memory fallback as not durable', () => {
    const quota = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => undefined };
    Object.defineProperty(globalThis, 'localStorage', { value: quota, configurable: true });
    try {
      const storage = createSafeBrowserStorage();
      storage.setItem('k', 'v');
      expect(storage.getItem('k')).toBe('v');
      expect(storage.persisted?.('k')).toBe(false);
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});

describe('the desktop transport', () => {
  it('sends a restore as its own command and an export through dispatch', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const transport = new TauriCoreTransport({
      invokeFn: (async (cmd: string, args?: Record<string, unknown>) => {
        calls.push({ cmd, args });
        return cmd === 'tokizora_dispatch_json' ? '{"fileName":"x.json"}' : null;
      }) as never,
    });
    await transport.exportBackup(TZ, NOW);
    await transport.restoreBackup('text', TZ, NOW);
    expect(calls[0].args).toEqual({ requestJson: JSON.stringify({ method: 'exportBackup', viewTz: TZ }), nowMs: NOW });
    expect(calls[1]).toEqual({ cmd: 'tokizora_restore_backup', args: { text: 'text', viewTz: TZ, nowMs: NOW } });
  });

  it('keeps the invalidBackup kind', () => {
    expect(normalizeTauriError({ kind: 'invalidBackup', message: 'the backup is damaged' }).kind).toBe('invalidBackup');
  });
});
