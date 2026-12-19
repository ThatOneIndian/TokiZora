import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  PREFERENCES_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  createMemoryStorage,
  type StorageAdapter,
} from '../bridge';
import { createDemoSeed, DEMO_TZ } from './fixtures/demoSeed';
import { MONDAY_24H } from './fixtures/locale';

const WASM_PATH = resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm');
const wasmBytes = readFileSync(WASM_PATH);

const ANCHOR_DATE = '2026-12-07';

async function createSeededBridge(
  storage: StorageAdapter = createMemoryStorage(),
): Promise<CoreBridge> {
  return CoreBridge.create({ readLocale: MONDAY_24H,
    wasmBytes,
    storage,
    seedItems: createDemoSeed(ANCHOR_DATE),
    defaultPreferences: { viewTz: DEMO_TZ, secondaryTimeZones: ['Asia/Tokyo'] },
  });
}

describe('CoreBridge + tokizora-wasm integration', () => {
  const activeBridges: CoreBridge[] = [];

  afterEach(() => {
    while (activeBridges.length > 0) {
      activeBridges.pop()?.dispose();
    }
  });

  it('loads real WASM module and returns a non-empty version string', async () => {
    const bridge = await createSeededBridge();
    activeBridges.push(bridge);

    const version = bridge.getVersion();
    expect(typeof version).toBe('string');
    expect(version.trim().length).toBeGreaterThan(0);
  });

  it('projects demo seed across anchor week with context ribbons, recurring overrides, buffer collision packing, and unscheduled TBD/tasks', async () => {
    const bridge = await createSeededBridge();
    activeBridges.push(bridge);

    const week = bridge.projectRange('2026-12-07', '2026-12-13', DEMO_TZ);
    expect(week.days).toHaveLength(7);
    expect(week.contextRibbons.some((c) => c.title === 'Tokyo Architecture Summit')).toBe(true);

    // Monday 2026-12-07: Context, FixedUtc meetings, FloatingLocal events, scheduled Task, Monday standup
    const monday = week.days[0];
    expect(monday.date).toBe('2026-12-07');
    expect(monday.contextRibbons.some((c) => c.title === 'Tokyo Architecture Summit')).toBe(true);

    const mondayTitles = monday.timedItems.map((t) => t.item.title);
    expect(mondayTitles).toContain('Weekly Studio Standup');
    expect(mondayTitles).toContain('Hoshizora Design Review');
    expect(mondayTitles).toContain('Finalize Tokizora WASM Audit');
    expect(mondayTitles).toContain('Rust Core Sync w/ Kenji');
    expect(mondayTitles).toContain('Dentist Appointment');
    expect(mondayTitles).toContain('Tokyo Dinner — Omotesando');

    // Buffer-aware collision packing: Rust Core Sync (14:00-15:00 + 15m recovery = 15:15)
    // collides with Dentist Appointment (15:30-16:30 - 30m travel = 15:00)
    const rustSync = monday.timedItems.find((t) => t.item.id === 'seed-rust-sync');
    const dentist = monday.timedItems.find((t) => t.item.id === 'seed-dentist');
    expect(rustSync).toBeDefined();
    expect(dentist).toBeDefined();
    expect(rustSync?.hasBufferConflict).toBe(true);
    expect(dentist?.hasBufferConflict).toBe(true);
    expect(rustSync?.columnCount).toBeGreaterThanOrEqual(2);
    expect(dentist?.columnCount).toBeGreaterThanOrEqual(2);
    expect(rustSync?.columnIndex).not.toBe(dentist?.columnIndex);

    // Wednesday 2026-12-09: Recurring standup overridden (+1h and renamed)
    const wednesday = week.days[2];
    expect(wednesday.date).toBe('2026-12-09');
    expect(
      wednesday.timedItems.some((t) => t.item.title === 'Studio Standup (Extended Q&A)'),
    ).toBe(true);
    expect(
      wednesday.timedItems.some((t) => t.item.title === 'Weekly Studio Standup'),
    ).toBe(false);

    // Friday 2026-12-11: Recurring standup cancelled
    const friday = week.days[4];
    expect(friday.date).toBe('2026-12-11');
    expect(
      friday.timedItems.some((t) => t.item.title.includes('Standup')),
    ).toBe(false);

    // Unscheduled TBD drafts & Tasks
    const unscheduled = bridge.listUnscheduled();
    expect(unscheduled.filter((i) => i.kind === 'tbdDraft').length).toBeGreaterThanOrEqual(2);
    expect(unscheduled.filter((i) => i.kind === 'task').length).toBeGreaterThanOrEqual(3);

    // Rolling 4-week range projects 28 days cleanly
    const days = bridge.projectRange('2026-12-07', '2027-01-03', DEMO_TZ);
    expect(days.days).toHaveLength(28);
  });

  it('shifts FixedUtc meetings by exact timezone offset while keeping FloatingLocal pinned at wall-clock time', async () => {
    const bridge = await createSeededBridge();
    activeBridges.push(bridge);

    const laDay = bridge.projectDay('2026-12-07', 'America/Los_Angeles');
    const tokyoDay07 = bridge.projectDay('2026-12-07', 'Asia/Tokyo');
    const tokyoDay08 = bridge.projectDay('2026-12-08', 'Asia/Tokyo');

    // FloatingLocal "Tokyo Dinner — Omotesando" stays at 19:00-20:30 on 2026-12-07 in both TZs
    const laDinner = laDay.timedItems.find((t) => t.item.id === 'seed-tokyo-dinner');
    const tokyoDinner = tokyoDay07.timedItems.find((t) => t.item.id === 'seed-tokyo-dinner');
    expect(laDinner).toBeDefined();
    expect(tokyoDinner).toBeDefined();
    expect(laDinner?.startLabel).toBe('19:00');
    expect(laDinner?.endLabel).toBe('20:30');
    expect(tokyoDinner?.startLabel).toBe('19:00');
    expect(tokyoDinner?.endLabel).toBe('20:30');
    expect(tokyoDinner?.isFloating).toBe(true);

    // FixedUtc "Hoshizora Design Review" is 09:30-10:30 PST (17:30-18:30Z) -> 02:30-03:30 JST on 2026-12-08 (+17h offset)
    const laDesign = laDay.timedItems.find((t) => t.item.id === 'seed-design-review');
    const tokyoDesign = tokyoDay08.timedItems.find((t) => t.item.id === 'seed-design-review');
    expect(laDesign).toBeDefined();
    expect(tokyoDesign).toBeDefined();
    expect(laDesign?.startLabel).toBe('09:30');
    expect(laDesign?.endLabel).toBe('10:30');
    expect(tokyoDesign?.startLabel).toBe('02:30');
    expect(tokyoDesign?.endLabel).toBe('03:30');
    expect(tokyoDesign?.isFloating).toBe(false);

    // FixedUtc "Rust Core Sync w/ Kenji" is 14:00-15:00 PST (22:00-23:00Z) -> 07:00-08:00 JST on 2026-12-08 (+17h offset)
    const laSync = laDay.timedItems.find((t) => t.item.id === 'seed-rust-sync');
    const tokyoSync = tokyoDay08.timedItems.find((t) => t.item.id === 'seed-rust-sync');
    expect(laSync?.startLabel).toBe('14:00');
    expect(tokyoSync?.startLabel).toBe('07:00');
    expect(tokyoSync?.endLabel).toBe('08:00');
  });

  it('parses NLP quick-add input into structured CalendarItem draft and live highlight tokens', async () => {
    const bridge = await createSeededBridge();
    activeBridges.push(bridge);

    const parsed = bridge.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-07T09:00:00',
      'America/Los_Angeles',
    );

    expect(parsed.draft.title).toBe('Dentist');
    expect(parsed.draft.kind).toBe('event');
    expect(parsed.draft.timeMode.kind).toBe('floatingLocal');
    if (parsed.draft.timeMode.kind === 'floatingLocal') {
      expect(parsed.draft.timeMode.startLocal).toBe('2026-12-10T14:00:00');
      expect(parsed.draft.timeMode.endLocal).toBe('2026-12-10T15:00:00');
    }
    expect(parsed.draft.buffers.travelMin).toBe(25);
    expect(parsed.tokens.length).toBeGreaterThan(0);
    expect(parsed.tokens.some((tok) => tok.kind === 'buffer')).toBe(true);
    expect(parsed.tokens.some((tok) => tok.kind === 'timeMode')).toBe(true);
  });

  it('executes bulkShiftRemaining atomically and cancels pending sync on undo within 5s grace window', async () => {
    const bridge = await createSeededBridge();
    activeBridges.push(bridge);

    const beforeSync = bridge.getItem('seed-rust-sync');
    const beforeDentist = bridge.getItem('seed-dentist');
    const beforeDinner = bridge.getItem('seed-tokyo-dinner');
    expect(beforeSync).not.toBeNull();
    expect(beforeDentist).not.toBeNull();
    expect(beforeDinner).not.toBeNull();

    const shiftResult = bridge.bulkShiftRemaining(
      '2026-12-07',
      13 * 60,
      30,
      'America/Los_Angeles',
      1_000_000,
    );

    expect(shiftResult.affectedIds.length).toBeGreaterThanOrEqual(2);
    expect(shiftResult.pendingSyncDeadlineMs).toBe(1_005_000);
    expect(bridge.canUndo()).toBe(true);
    // Local-only seed items are shifted but never queued (default `syncLocalOnlyItems = false`).
    const queuedIds = shiftResult.affectedIds.filter(
      (id) => bridge.getItem(id)?.syncState !== 'localOnly',
    );
    expect(queuedIds.length).toBeGreaterThanOrEqual(1);
    expect(bridge.pendingSyncCount()).toBe(queuedIds.length);

    // Verify shifted times
    const shiftedDinner = bridge.getItem('seed-tokyo-dinner');
    expect(shiftedDinner?.timeMode).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-12-07T19:30:00',
      endLocal: '2026-12-07T21:00:00',
      originTz: 'Asia/Tokyo',
    });

    // Undo within the 5-second grace window
    const undoResult = bridge.undo(1_001_000);
    expect(undoResult).not.toBeNull();
    expect(bridge.getItem('seed-rust-sync')).toEqual(beforeSync);
    expect(bridge.getItem('seed-dentist')).toEqual(beforeDentist);
    expect(bridge.getItem('seed-tokyo-dinner')).toEqual(beforeDinner);
    expect(bridge.pendingSyncCount()).toBe(0);
    expect(bridge.canRedo()).toBe(true);
  });

  it('persists snapshots and preferences across CoreBridge reloads and restores seed via resetCalendar', async () => {
    const storage = createMemoryStorage();
    const bridge1 = await createSeededBridge(storage);
    activeBridges.push(bridge1);

    const parsed = bridge1.parseQuickAdd(
      'Coffee with Kenji tomorrow 3pm 45m floating',
      '2026-12-07T09:00:00',
      'America/Los_Angeles',
    );
    const createdId = parsed.draft.id;

    const mutation = bridge1.applyCommand(
      { kind: 'createItem', item: parsed.draft },
      2_000_000,
    );
    expect(mutation.affectedIds).toContain(createdId);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).not.toBeNull();

    const updatedPrefs = bridge1.updatePreferences({
      theme: 'asazora',
      viewTz: 'Asia/Tokyo',
      viewMode: 'month',
      quietHoursCollapsed: false,
      tbdDrawerOpen: false,
    });
    expect(updatedPrefs.theme).toBe('asazora');
    expect(storage.getItem(PREFERENCES_STORAGE_KEY)).not.toBeNull();

    // Reload into a fresh CoreBridge sharing the same storage
    const bridge2 = await CoreBridge.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage,
    });
    activeBridges.push(bridge2);

    const reloadedItem = bridge2.getItem(createdId);
    expect(reloadedItem).not.toBeNull();
    expect(reloadedItem?.title).toBe('Coffee with Kenji');

    expect(bridge2.getPreferences()).toEqual({
      theme: 'asazora',
      viewTz: 'Asia/Tokyo',
      secondaryTimeZones: ['America/Los_Angeles'],
      viewMode: 'month',
      quietHoursCollapsed: false,
      tbdDrawerOpen: false,
      switches: {},
    });

    // Resetting with a seed removes the custom item and restores the seed
    const resetItems = bridge2.resetCalendar(createDemoSeed(ANCHOR_DATE));
    expect(bridge2.getItem(createdId)).toBeNull();
    expect(resetItems.some((item: { id: string }) => item.id === 'seed-tokyo-dinner')).toBe(true);
    expect(bridge2.canUndo()).toBe(false);
  });
});
