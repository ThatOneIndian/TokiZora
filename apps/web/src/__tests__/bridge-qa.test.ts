import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  createMemoryStorage,
  initWasm,
  type StorageAdapter,
} from '../bridge';
import {
  DEFAULT_VIEW_TZ,
  PREVIEW_TIMEZONES,
  createDemoSeed,
} from '../data/seed';
import {
  ASAZORA_TOKENS,
  TYPOGRAPHY,
  YOZORA_TOKENS,
  editorialFont,
  getThemeTokens,
  tabularNumsStyle,
  uiFont,
} from '../theme/tokens';
import { ThemeProvider, useTheme } from '../theme/ThemeContext';
import { MONDAY_24H } from './fixtures/locale';

const WASM_PATH = resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm');
const SRC_ROOT = resolve(__dirname, '..');
const wasmBytes = readFileSync(WASM_PATH);

const ANCHOR_DATE = '2026-12-07';

async function createSeededBridge(
  storage: StorageAdapter = createMemoryStorage(),
  anchorDate: string = ANCHOR_DATE,
): Promise<CoreBridge> {
  return CoreBridge.create({ readLocale: MONDAY_24H,
    wasmBytes,
    storage,
    seedItems: createDemoSeed(anchorDate),
  });
}

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

describe('CoreBridge & Stream 1 Adversarial QA', () => {
  const activeBridges: CoreBridge[] = [];

  afterEach(() => {
    while (activeBridges.length > 0) {
      activeBridges.pop()?.dispose();
    }
  });

  describe('1. Corrupt Storage & Resilience', () => {
    it('backs up corrupt snapshot storage instead of replacing it with the demo seed', async () => {
      for (const badSnapshot of ['{not valid json', '{"items":"bad"}', '{}', '[]', '123']) {
        const storage = createMemoryStorage({
          [SNAPSHOT_STORAGE_KEY]: badSnapshot,
        });

        const bridge = await createSeededBridge(storage);
        activeBridges.push(bridge);

        // Never mixes demo data into (unreadable) real data.
        expect(bridge.listItems()).toEqual([]);
        const recovery = bridge.getStartupRecovery();
        expect(recovery, badSnapshot).not.toBeNull();
        expect(recovery!.persistenceEnabled).toBe(true);
        expect(recovery!.backupKey).toMatch(/^tokizora\.v1\.snapshot\.backup\./);
        expect(storage.getItem(recovery!.backupKey!)).toBe(badSnapshot);
        // The original is untouched until the user makes a change.
        expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toBe(badSnapshot);
      }
    });

    it('sanitizes corrupt JSON, invalid enums, whitespace, and invalid IANA viewTz in preferences storage', async () => {
      const badJsonStorage = createMemoryStorage({
        [PREFERENCES_STORAGE_KEY]: '{broken-json',
      });
      const b1 = await createSeededBridge(badJsonStorage);
      activeBridges.push(b1);
      expect(b1.getPreferences()).toEqual(DEFAULT_PREFERENCES);

      const invalidFieldsStorage = createMemoryStorage({
        [PREFERENCES_STORAGE_KEY]: JSON.stringify({
          theme: 'neon',
          viewMode: 'decade',
          viewTz: 'Invalid/Zone',
          quietHoursCollapsed: 'nope',
          tbdDrawerOpen: 42,
        }),
      });
      const b2 = await createSeededBridge(invalidFieldsStorage);
      activeBridges.push(b2);
      const prefs2 = b2.getPreferences();
      expect(prefs2).toEqual(DEFAULT_PREFERENCES);
      expect(() => b2.projectDay(ANCHOR_DATE, prefs2.viewTz)).not.toThrow();

      const emptyTzStorage = createMemoryStorage({
        [PREFERENCES_STORAGE_KEY]: JSON.stringify({
          theme: 'asazora',
          viewMode: 'day',
          viewTz: '   ',
          quietHoursCollapsed: false,
          tbdDrawerOpen: false,
        }),
      });
      const b3 = await createSeededBridge(emptyTzStorage);
      activeBridges.push(b3);
      expect(b3.getPreferences()).toEqual({
        theme: 'asazora',
        viewMode: 'day',
        viewTz: DEFAULT_VIEW_TZ,
        secondaryTimeZones: ['Asia/Tokyo'],
        quietHoursCollapsed: false,
        tbdDrawerOpen: false,
        switches: {},
      });

      const paddedTzStorage = createMemoryStorage({
        [PREFERENCES_STORAGE_KEY]: JSON.stringify({
          viewTz: '  Asia/Tokyo  ',
        }),
      });
      const b4 = await createSeededBridge(paddedTzStorage);
      activeBridges.push(b4);
      expect(b4.getPreferences().viewTz).toBe('Asia/Tokyo');
      expect(() =>
        b4.projectDay(ANCHOR_DATE, b4.getPreferences().viewTz),
      ).not.toThrow();

      // Updating preferences with an invalid timezone keeps the existing valid timezone
      const afterBadUpdate = b4.updatePreferences({
        viewTz: 'Mars/Olympus_Mons',
        theme: 'asazora',
      });
      expect(afterBadUpdate.viewTz).toBe('Asia/Tokyo');
      expect(afterBadUpdate.theme).toBe('asazora');
    });

    it('handles StorageAdapter QuotaExceededError on setItem without crashing CoreBridge mutations', async () => {
      const backing = new Map<string, string>();
      const quotaStorage: StorageAdapter = {
        getItem(key) {
          return backing.get(key) ?? null;
        },
        setItem() {
          throw new Error('QuotaExceededError: storage full');
        },
        removeItem(key) {
          backing.delete(key);
        },
      };

      const bridge = await createSeededBridge(quotaStorage);
      activeBridges.push(bridge);

      const parsed = bridge.parseQuickAdd(
        'Quota Resilience Check tomorrow 10am 30m',
        '2026-12-07T09:00:00',
        DEFAULT_VIEW_TZ,
      );
      const created = bridge.applyCommand(
        { kind: 'createItem', item: parsed.draft },
        10_000,
      );
      expect(created.affectedIds).toContain(parsed.draft.id);
      expect(bridge.getItem(parsed.draft.id)).not.toBeNull();

      const shifted = bridge.bulkShiftRemaining(
        ANCHOR_DATE,
        13 * 60,
        15,
        DEFAULT_VIEW_TZ,
        11_000,
      );
      expect(shifted.affectedIds.length).toBeGreaterThan(0);

      expect(bridge.undo(12_000)).not.toBeNull();
      expect(bridge.redo(13_000)).not.toBeNull();
      expect(bridge.flushDueSync(25_000).length).toBeGreaterThan(0);

      const updatedPrefs = bridge.updatePreferences({ theme: 'asazora' });
      expect(updatedPrefs.theme).toBe('asazora');

      const reset = bridge.resetDemoData(createDemoSeed(ANCHOR_DATE));
      expect(reset.some((item) => item.id === 'seed-tokyo-dinner')).toBe(true);
    });

    it('falls back cleanly in createSafeBrowserStorage when globalThis.localStorage throws QuotaExceededError', async () => {
      await initWasm({ wasmBytes });
      const originalDescriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        'localStorage',
      );
      const throwingBrowserStorage = {
        length: 0,
        clear() {},
        key() {
          return null;
        },
        getItem() {
          return null;
        },
        setItem() {
          throw new Error('QuotaExceededError');
        },
        removeItem() {
          throw new Error('SecurityError');
        },
      } as Storage;

      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: throwingBrowserStorage,
      });

      try {
        const bridge = await CoreBridge.create({ readLocale: MONDAY_24H,
          wasmBytes,
          seedItems: createDemoSeed(ANCHOR_DATE),
        });
        activeBridges.push(bridge);

        const parsed = bridge.parseQuickAdd(
          'Fallback Storage Item tomorrow 2pm 45m',
          '2026-12-07T09:00:00',
          DEFAULT_VIEW_TZ,
        );
        bridge.applyCommand({ kind: 'createItem', item: parsed.draft }, 5_000);
        expect(bridge.getItem(parsed.draft.id)).not.toBeNull();
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
        } else {
          delete (globalThis as Record<string, unknown>).localStorage;
        }
      }
    });
  });

  describe('2. Command Lifecycle & Sync Grace Edge Cases', () => {
    it('promotes an unscheduled TbdDraft via scheduleItem, persists across reload, and supports undo/redo', async () => {
      const storage = createMemoryStorage();
      const bridge1 = await createSeededBridge(storage);
      activeBridges.push(bridge1);

      expect(
        bridge1.listUnscheduled().some((item) => item.id === 'seed-tbd-sam'),
      ).toBe(true);

      const scheduleRes = bridge1.applyCommand(
        {
          kind: 'scheduleItem',
          itemId: 'seed-tbd-sam',
          timeMode: {
            kind: 'floatingLocal',
            startLocal: '2026-12-07T18:00:00',
            endLocal: '2026-12-07T19:00:00',
            originTz: 'Asia/Tokyo',
          },
        },
        100_000,
      );
      expect(scheduleRes.affectedIds).toEqual(['seed-tbd-sam']);
      expect(
        bridge1.listUnscheduled().some((item) => item.id === 'seed-tbd-sam'),
      ).toBe(false);

      const mondayAfterSchedule = bridge1.projectDay(
        '2026-12-07',
        DEFAULT_VIEW_TZ,
      );
      expect(
        mondayAfterSchedule.timedItems.some(
          (t) => t.item.id === 'seed-tbd-sam',
        ),
      ).toBe(true);

      // Reload verifies scheduled item persisted
      const bridgeReloaded = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
      activeBridges.push(bridgeReloaded);
      expect(
        bridgeReloaded
          .listUnscheduled()
          .some((item) => item.id === 'seed-tbd-sam'),
      ).toBe(false);
      expect(
        bridgeReloaded
          .projectDay('2026-12-07', DEFAULT_VIEW_TZ)
          .timedItems.some((t) => t.item.id === 'seed-tbd-sam'),
      ).toBe(true);

      // Undo returns it to unscheduled
      const undoRes = bridge1.undo(101_000);
      expect(undoRes).not.toBeNull();
      expect(
        bridge1.listUnscheduled().some((item) => item.id === 'seed-tbd-sam'),
      ).toBe(true);
      expect(
        bridge1
          .projectDay('2026-12-07', DEFAULT_VIEW_TZ)
          .timedItems.some((t) => t.item.id === 'seed-tbd-sam'),
      ).toBe(false);
      expect(bridge1.pendingSyncCount()).toBe(0);

      // Redo puts it back on the grid, re-arms pending sync, and persists across reload
      const redoRes = bridge1.redo(102_000);
      expect(redoRes).not.toBeNull();
      // seed-tbd-sam is local-only: redo re-applies it but nothing is queued by default.
      expect(redoRes?.pendingSyncDeadlineMs).toBeNull();
      expect(bridge1.pendingSyncCount()).toBe(0);
      expect(
        bridge1.listUnscheduled().some((item) => item.id === 'seed-tbd-sam'),
      ).toBe(false);

      const bridgeAfterRedo = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
      activeBridges.push(bridgeAfterRedo);
      expect(
        bridgeAfterRedo
          .projectDay('2026-12-07', DEFAULT_VIEW_TZ)
          .timedItems.some((t) => t.item.id === 'seed-tbd-sam'),
      ).toBe(true);
    });

    it('flushes pending sync only at/after deadline, transitions pendingPush -> clean, and persists clean state', async () => {
      const storage = createMemoryStorage();
      const bridge1 = await createSeededBridge(storage);
      activeBridges.push(bridge1);

      const original = bridge1.getItem('seed-design-review');
      expect(original).not.toBeNull();
      expect(original?.syncState).toBe('clean');

      const mutation = bridge1.applyCommand(
        {
          kind: 'updateItem',
          item: {
            ...original!,
            title: 'Hoshizora Design Review (Final)',
          },
        },
        500_000,
      );

      expect(mutation.pendingSyncDeadlineMs).toBe(505_000);
      expect(bridge1.nextSyncDeadlineMs()).toBe(505_000);
      expect(bridge1.pendingSyncCount()).toBe(1);
      expect(bridge1.pendingSyncOperations()).toHaveLength(1);
      expect(bridge1.getItem('seed-design-review')?.syncState).toBe(
        'pendingPush',
      );

      // Before deadline: nothing flushes
      const earlyFlush = bridge1.flushDueSync(504_999);
      expect(earlyFlush).toEqual([]);
      expect(bridge1.pendingSyncCount()).toBe(1);
      expect(bridge1.getItem('seed-design-review')?.syncState).toBe(
        'pendingPush',
      );

      // At deadline: operation flushes, state becomes clean, and persists across reload
      const dueFlush = bridge1.flushDueSync(505_000);
      expect(dueFlush).toHaveLength(1);
      expect(dueFlush[0].itemId).toBe('seed-design-review');
      expect(dueFlush[0].kind).toBe('upsert');
      expect(bridge1.pendingSyncCount()).toBe(0);
      expect(bridge1.nextSyncDeadlineMs()).toBeUndefined();
      expect(bridge1.getItem('seed-design-review')?.syncState).toBe('clean');

      const bridge2 = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
      activeBridges.push(bridge2);
      expect(bridge2.pendingSyncCount()).toBe(0);
      expect(bridge2.getItem('seed-design-review')?.syncState).toBe('clean');
      expect(bridge2.getItem('seed-design-review')?.title).toBe(
        'Hoshizora Design Review (Final)',
      );
    });

    it('enforces disposed state across methods and makes double dispose() a safe no-op', async () => {
      const bridge = await createSeededBridge();
      bridge.dispose();
      expect(() => bridge.dispose()).not.toThrow();

      expect(() => bridge.getVersion()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ)).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() =>
        bridge.projectRange(ANCHOR_DATE, '2026-12-13', DEFAULT_VIEW_TZ),
      ).toThrow('CoreBridge has been disposed');
      expect(() => bridge.listItems()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.listUnscheduled()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.getItem('seed-tokyo-dinner')).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() =>
        bridge.parseQuickAdd('Test 10am', '2026-12-07T09:00:00', DEFAULT_VIEW_TZ),
      ).toThrow('CoreBridge has been disposed');
      expect(() =>
        bridge.applyCommand({ kind: 'deleteItem', itemId: 'seed-tokyo-dinner' }),
      ).toThrow('CoreBridge has been disposed');
      expect(() =>
        bridge.bulkShiftRemaining(ANCHOR_DATE, 600, 15, DEFAULT_VIEW_TZ),
      ).toThrow('CoreBridge has been disposed');
      expect(() => bridge.undo()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.redo()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.canUndo()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.canRedo()).toThrow('CoreBridge has been disposed');
      expect(() => bridge.pendingSyncCount()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.pendingSyncOperations()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.nextSyncDeadlineMs()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.flushDueSync()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.exportSnapshotJson()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.exportSnapshot()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.getPreferences()).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.updatePreferences({ theme: 'asazora' })).toThrow(
        'CoreBridge has been disposed',
      );
      expect(() => bridge.resetDemoData()).toThrow(
        'CoreBridge has been disposed',
      );
    });

    it('keeps initWasm idempotent when called concurrently and repeatedly', async () => {
      await Promise.all([
        initWasm({ wasmBytes }),
        initWasm({ wasmBytes }),
        initWasm(),
      ]);
      await expect(initWasm({ wasmBytes })).resolves.toBeUndefined();
      await expect(initWasm()).resolves.toBeUndefined();
    });
  });

  describe('3. Seed & Dual-Time / DST Edge Cases', () => {
    it.each(['2026-03-08', '2026-11-01'])(
      'projects DST transition seed (%s) cleanly across all preview timezones with FloatingLocal pinned',
      async (dstAnchor) => {
        const bridge = await createSeededBridge(createMemoryStorage(), dstAnchor);
        activeBridges.push(bridge);

        // Anchor day FixedUtc items in America/Los_Angeles still land at intended local clock
        const laDay = bridge.projectDay(dstAnchor, 'America/Los_Angeles');
        const laDesign = laDay.timedItems.find(
          (t) => t.item.id === 'seed-design-review',
        );
        expect(laDesign?.startLabel).toBe('09:30');
        expect(laDesign?.endLabel).toBe('10:30');

        for (const tz of PREVIEW_TIMEZONES) {
          const range = bridge.projectRange(dstAnchor, dstAnchor, tz);
          expect(range.days).toHaveLength(1);
          expect(range.days[0].timedItems.length).toBeGreaterThan(0);

          const dinner = range.days[0].timedItems.find(
            (t) => t.item.id === 'seed-tokyo-dinner',
          );
          expect(dinner).toBeDefined();
          expect(dinner?.isFloating).toBe(true);
          expect(dinner?.startLabel).toBe('19:00');
          expect(dinner?.endLabel).toBe('20:30');
        }
      },
    );

    it('computes distinct totalGridPx and seamPx for collapsed vs expanded quietHours', async () => {
      const bridge = await createSeededBridge();
      activeBridges.push(bridge);

      const collapsed = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, {
        collapsed: true,
        startMin: 0,
        endMin: 360,
        seamPx: 28,
        pxPerHour: 60,
      });
      const expanded = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, {
        collapsed: false,
        startMin: 0,
        endMin: 360,
        seamPx: 28,
        pxPerHour: 60,
      });

      expect(collapsed.quietHours.collapsed).toBe(true);
      expect(collapsed.quietHours.seamPx).toBe(28);
      expect(collapsed.quietHours.gridStartMin).toBe(360);
      expect(collapsed.quietHours.totalGridPx).toBe(28 + 18 * 60);

      expect(expanded.quietHours.collapsed).toBe(false);
      expect(expanded.quietHours.seamPx).toBe(0);
      expect(expanded.quietHours.gridStartMin).toBe(0);
      expect(expanded.quietHours.totalGridPx).toBe(24 * 60);
      expect(expanded.quietHours.totalGridPx).toBeGreaterThan(
        collapsed.quietHours.totalGridPx,
      );
    });
  });

  describe('4. Theme Tokens & Metro Bundle Safety', () => {
    it('matches exact SPEC.md color tokens and typography rules', () => {
      expect(YOZORA_TOKENS.sky).toBe('#0B0C1A');
      expect(YOZORA_TOKENS.surface).toBe('#101224');
      expect(YOZORA_TOKENS.elevated).toBe('#171A33');
      expect(YOZORA_TOKENS.gold).toBe('#E8C87A');
      expect(YOZORA_TOKENS.blue).toBe('#7C9EF8');
      expect(YOZORA_TOKENS.teal).toBe('#64D2C5');
      expect(YOZORA_TOKENS.rose).toBe('#E684A7');
      expect(YOZORA_TOKENS.coral).toBe('#F07178');

      expect(ASAZORA_TOKENS.sky).toBe('#F6F5F0');
      expect(ASAZORA_TOKENS.surface).toBe('#EFEDE6');
      expect(ASAZORA_TOKENS.elevated).toBe('#FFFFFF');
      expect(ASAZORA_TOKENS.textPrimary).toBe('#14162B');

      expect(getThemeTokens('yozora')).toBe(YOZORA_TOKENS);
      expect(getThemeTokens('asazora')).toBe(ASAZORA_TOKENS);

      expect(tabularNumsStyle.fontVariant).toContain('tabular-nums');
      expect(TYPOGRAPHY.tabularNumsStyle.fontVariant).toContain('tabular-nums');
      expect(editorialFont).toContain('Cormorant Garamond');
      expect(uiFont).toContain('Outfit');
      expect(uiFont).toContain('Noto Sans JP');

      expect(typeof ThemeProvider).toBe('function');
      expect(typeof useTheme).toBe('function');

      const iconSource = readFileSync(
        join(SRC_ROOT, 'components', 'TokizoraIcon.tsx'),
        'utf8',
      );
      expect(iconSource).toContain('react-native-svg');
      expect(iconSource).toContain('#0B0C1A');
      expect(iconSource).toContain('#E8C87A');
      expect(iconSource).toContain('#151830');
      expect(iconSource).toContain('#686C8E');
      expect(iconSource).toContain('#7C9EF8');
      expect(iconSource).toContain('#FFFFFF');
    });

    it('ensures Metro bundle safety: no import.meta or node:fs/fs in app source, and WASM imported only inside src/bridge/', () => {
      const targetDirs = ['bridge', 'theme', 'components', 'data'];
      const files = targetDirs.flatMap((dir) => listTsFiles(join(SRC_ROOT, dir)));
      expect(files.length).toBeGreaterThanOrEqual(6);

      for (const filePath of files) {
        const content = readFileSync(filePath, 'utf8');
        expect(content).not.toMatch(/\bimport\.meta\b/);
        expect(content).not.toMatch(/['"]node:fs['"]|['"]fs['"]/);

        const importsWasm = /['"]\.\.\/wasm\/tokizora_wasm['"]/.test(content);
        if (filePath.endsWith(join('bridge', 'WasmCoreTransport.ts'))) {
          expect(importsWasm).toBe(true);
        } else if (!filePath.includes(`${join('src', 'bridge')}/`)) {
          expect(importsWasm).toBe(false);
        }
      }
    });
  });
});
