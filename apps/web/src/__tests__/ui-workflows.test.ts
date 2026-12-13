import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  createMemoryStorage,
  type CalendarItem,
  type QuietHoursConfig,
  type QuietHoursSummary,
} from '../bridge';
import { createDemoSeed, DEFAULT_VIEW_TZ } from '../data/seed';
import {
  buildTimeModeForSlot,
  convertItemTimeMode,
  createItemId,
  formatDayHeader,
  formatDuration,
  formatMinutes,
  formatMonthYear,
  addMonths,
  getMonthGridDates,
  getWeekDates,
  gridYToMinute,
  minuteToGridY,
  shiftTimeModeByMinutes,
} from '../utils/dates';

const WASM_PATH = resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm');
const wasmBytes = readFileSync(WASM_PATH);
const ANCHOR_DATE = '2026-12-07';

const DEFAULT_QH_CONFIG: QuietHoursConfig = {
  startMin: 0,
  endMin: 360,
  collapsed: true,
  seamPx: 28,
  pxPerHour: 64,
};

async function createTestBridge(): Promise<CoreBridge> {
  return CoreBridge.create({
    wasmBytes,
    storage: createMemoryStorage(),
    seedItems: createDemoSeed(ANCHOR_DATE),
  });
}

describe('utils/dates', () => {
  it('computes the Monday-first week and the whole weeks of a month', () => {
    // 2026-12-09 is a Wednesday -> Monday is 2026-12-07
    const week = getWeekDates('2026-12-09');
    expect(week).toHaveLength(7);
    expect(week[0]).toBe('2026-12-07');
    expect(week[6]).toBe('2026-12-13');

    const month = getMonthGridDates('2026-12-09');
    expect([month.length, month[0], month[34]]).toEqual([35, '2026-11-30', '2027-01-03']);
    expect(getMonthGridDates('2027-02-28')).toHaveLength(28); // starts on a Monday, four weeks exactly
    expect(getMonthGridDates('2026-08-31')).toHaveLength(42);

    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-09', 1)).toBe('2027-01-09');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('formats editorial month/year, day headers, minutes, and durations', () => {
    expect(formatMonthYear('2026-12-07')).toBe('December 2026');
    expect(formatDayHeader('2026-12-07')).toBe('Mon 7');
    expect(formatMinutes(570)).toBe('09:30');
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(90)).toBe('1h 30m');
    expect(formatDuration(120)).toBe('2h');
  });

  it('maps minuteToGridY and gridYToMinute identically for collapsed and expanded quiet hours', () => {
    const collapsedSummary: QuietHoursSummary = {
      startMin: 0,
      endMin: 360,
      collapsed: true,
      seamPx: 28,
      gridStartMin: 360,
      totalGridPx: 28 + 18 * 64,
      hiddenItemCount: 0,
      label: '✦ 6 quiet hours',
    };

    expect(minuteToGridY(0, collapsedSummary, 64)).toBe(0);
    expect(minuteToGridY(360, collapsedSummary, 64)).toBe(28);
    expect(minuteToGridY(540, collapsedSummary, 64)).toBe(28 + 3 * 64); // 09:00
    expect(gridYToMinute(28 + 3 * 64, collapsedSummary, 64, 15)).toBe(540);

    const expandedSummary: QuietHoursSummary = {
      ...collapsedSummary,
      collapsed: false,
      seamPx: 0,
      gridStartMin: 0,
      totalGridPx: 24 * 64,
    };
    expect(minuteToGridY(360, expandedSummary, 64)).toBe(6 * 64);
    expect(minuteToGridY(540, expandedSummary, 64)).toBe(9 * 64);
    expect(gridYToMinute(9 * 64, expandedSummary, 64, 15)).toBe(540);
  });

  it('roundtrips FixedUtc <-> FloatingLocal via convertItemTimeMode preserving wall-clock time', () => {
    const fixed = buildTimeModeForSlot(
      '2026-12-07',
      14 * 60 + 30,
      90,
      'fixedUtc',
      'America/Los_Angeles',
    );
    expect(fixed.kind).toBe('fixedUtc');

    const asFloating = convertItemTimeMode(
      fixed,
      'floatingLocal',
      'America/Los_Angeles',
    );
    expect(asFloating).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-12-07T14:30:00',
      endLocal: '2026-12-07T16:00:00',
      originTz: 'America/Los_Angeles',
    });

    const backToFixed = convertItemTimeMode(
      asFloating,
      'fixedUtc',
      'America/Los_Angeles',
    );
    expect(backToFixed).toEqual(fixed);
  });

  it('shifts FixedUtc and FloatingLocal TimeModes cleanly by delta minutes', () => {
    const floating = buildTimeModeForSlot(
      '2026-12-07',
      19 * 60,
      60,
      'floatingLocal',
      'Asia/Tokyo',
    );
    expect(shiftTimeModeByMinutes(floating, 15)).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-12-07T19:15:00',
      endLocal: '2026-12-07T20:15:00',
      originTz: 'Asia/Tokyo',
    });

    const fixed = buildTimeModeForSlot(
      '2026-12-07',
      10 * 60,
      60,
      'fixedUtc',
      'UTC',
    );
    expect(shiftTimeModeByMinutes(fixed, -15)).toEqual({
      kind: 'fixedUtc',
      startUtc: '2026-12-07T09:45:00Z',
      endUtc: '2026-12-07T10:45:00Z',
    });
  });
});

describe('Real-WASM UI workflows via CoreBridge', () => {
  const bridges: CoreBridge[] = [];

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
  });

  it('creates an item from an empty grid slot and aligns minuteToGridY with Rust coreSpan', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const newItem: CalendarItem = {
      id: createItemId('slot'),
      calendarId: 'tokizora-local',
      externalId: null,
      icalUid: null,
      kind: 'event',
      title: 'Slot Click Strategy Sync',
      notes: '',
      location: 'Studio Room C',
      timeMode: buildTimeModeForSlot(
        ANCHOR_DATE,
        12 * 60,
        60,
        'fixedUtc',
        DEFAULT_VIEW_TZ,
      ),
      buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
      rrule: null,
      recurrenceMasterId: null,
      originalStartUtc: null,
      isCancelled: false,
      isCompleted: false,
      checklist: [],
      colorHex: '#7C9EF8',
      syncState: 'localOnly',
    };

    bridge.applyCommand({ kind: 'createItem', item: newItem }, 1000);
    const day = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, DEFAULT_QH_CONFIG);
    const projected = day.timedItems.find((t) => t.item.id === newItem.id);

    expect(projected).toBeDefined();
    expect(projected?.startLabel).toBe('12:00');
    expect(projected?.endLabel).toBe('13:00');
    expect(projected?.coreSpan.topPx).toBeCloseTo(
      minuteToGridY(12 * 60, day.quietHours, 64),
      6,
    );
  });

  it('edits item in Inspector: toggles FixedUtc -> FloatingLocal, attaches buffers + checklist, and persists', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const original = bridge.getItem('seed-design-review');
    expect(original).not.toBeNull();
    if (!original) return;

    const updated: CalendarItem = {
      ...original,
      timeMode: convertItemTimeMode(
        original.timeMode,
        'floatingLocal',
        DEFAULT_VIEW_TZ,
      ),
      buffers: { prepMin: 15, travelMin: 20, recoveryMin: 0 },
      checklist: [
        { id: 'chk-1', label: 'Bring color tokens deck', done: false },
      ],
    };

    bridge.applyCommand({ kind: 'updateItem', item: updated }, 2000);

    // Switch preview TZ to Asia/Tokyo: FloatingLocal stays pinned at 09:30!
    const tokyoDay = bridge.projectDay(
      ANCHOR_DATE,
      'Asia/Tokyo',
      DEFAULT_QH_CONFIG,
    );
    const projected = tokyoDay.timedItems.find(
      (t) => t.item.id === 'seed-design-review',
    );
    expect(projected).toBeDefined();
    expect(projected?.isFloating).toBe(true);
    expect(projected?.startLabel).toBe('09:30');
    expect(projected?.prepWing?.durationMin).toBe(15);
    expect(projected?.travelWing?.durationMin).toBe(20);
    expect(projected?.item.checklist).toHaveLength(1);
  });

  it('nudges an event card by -15m / +15m and restores original time on Undo', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const before = bridge.getItem('seed-tokyo-dinner');
    expect(before).not.toBeNull();
    if (!before) return;

    const nudged: CalendarItem = {
      ...before,
      timeMode: shiftTimeModeByMinutes(before.timeMode, -15),
    };
    bridge.applyCommand({ kind: 'updateItem', item: nudged }, 3000);

    let day = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, DEFAULT_QH_CONFIG);
    let projected = day.timedItems.find((t) => t.item.id === 'seed-tokyo-dinner');
    expect(projected?.startLabel).toBe('18:45');
    expect(projected?.endLabel).toBe('20:15');

    bridge.undo(3500);
    day = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, DEFAULT_QH_CONFIG);
    projected = day.timedItems.find((t) => t.item.id === 'seed-tokyo-dinner');
    expect(projected?.startLabel).toBe('19:00');
    expect(projected?.endLabel).toBe('20:30');
  });

  it('schedules an unscheduled TBD draft onto the grid and returns it to TBD Drawer on Undo', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const beforeUnscheduled = bridge.listUnscheduled();
    expect(beforeUnscheduled.some((i) => i.id === 'seed-tbd-sam')).toBe(true);

    const slotMode = buildTimeModeForSlot(
      ANCHOR_DATE,
      17 * 60,
      60,
      'floatingLocal',
      DEFAULT_VIEW_TZ,
    );
    bridge.applyCommand(
      { kind: 'scheduleItem', itemId: 'seed-tbd-sam', timeMode: slotMode },
      4000,
    );

    expect(bridge.listUnscheduled().some((i) => i.id === 'seed-tbd-sam')).toBe(
      false,
    );
    const dayAfter = bridge.projectDay(
      ANCHOR_DATE,
      DEFAULT_VIEW_TZ,
      DEFAULT_QH_CONFIG,
    );
    const scheduled = dayAfter.timedItems.find(
      (t) => t.item.id === 'seed-tbd-sam',
    );
    expect(scheduled).toBeDefined();
    expect(scheduled?.startLabel).toBe('17:00');

    bridge.undo(4500);
    expect(bridge.listUnscheduled().some((i) => i.id === 'seed-tbd-sam')).toBe(
      true,
    );
  });

  it('live-parses Quick-Add input and commits it onto the calendar', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const parsed = bridge.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-07T09:00:00',
      DEFAULT_VIEW_TZ,
    );
    expect(parsed.draft.title).toBe('Dentist');
    expect(parsed.tokens.length).toBeGreaterThanOrEqual(4);

    bridge.applyCommand({ kind: 'createItem', item: parsed.draft }, 5000);
    const thursday = bridge.projectDay(
      '2026-12-10',
      DEFAULT_VIEW_TZ,
      DEFAULT_QH_CONFIG,
    );
    const created = thursday.timedItems.find(
      (t) => t.item.id === parsed.draft.id,
    );
    expect(created).toBeDefined();
    expect(created?.startLabel).toBe('14:00');
    expect(created?.travelWing?.durationMin).toBe(25);
  });

  it('executes Running Late bulkShiftRemaining and cancels pending sync on Undo within 5s', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const res = bridge.bulkShiftRemaining(
      ANCHOR_DATE,
      13 * 60,
      30,
      DEFAULT_VIEW_TZ,
      10_000,
    );
    expect(res.affectedIds.length).toBeGreaterThanOrEqual(2);
    expect(res.pendingSyncDeadlineMs).toBe(15_000);
    // Local-only seed items are shifted but never queued (default `syncLocalOnlyItems = false`).
    const queuedIds = res.affectedIds.filter(
      (id) => bridge.getItem(id)?.syncState !== 'localOnly',
    );
    expect(queuedIds.length).toBeGreaterThanOrEqual(1);
    expect(bridge.pendingSyncCount()).toBe(queuedIds.length);

    const undoRes = bridge.undo(11_500);
    expect(undoRes).not.toBeNull();
    expect(bridge.pendingSyncCount()).toBe(0);
  });

  it('projects a month with scannable non-empty titles on every item', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const dates = getMonthGridDates(ANCHOR_DATE);
    const month = bridge.projectRange(
      dates[0],
      dates[dates.length - 1],
      DEFAULT_VIEW_TZ,
      DEFAULT_QH_CONFIG,
    );

    expect(month.days).toHaveLength(35);
    let totalTimed = 0;
    for (const day of month.days) {
      for (const timed of day.timedItems) {
        totalTimed += 1;
        expect(timed.item.title.trim().length).toBeGreaterThan(0);
        expect(timed.startLabel.length).toBeGreaterThan(0);
      }
      for (const allDay of day.allDayItems) {
        expect(allDay.title.trim().length).toBeGreaterThan(0);
      }
    }
    expect(totalTimed).toBeGreaterThan(10);
  });
});
