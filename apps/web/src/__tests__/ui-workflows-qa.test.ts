import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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
  gridYToMinute,
  minuteToGridY,
  shiftTimeModeByMinutes,
} from '../utils/dates';
import {
  computeEventCardGeometry,
  MIN_CORE_CARD_HEIGHT_PX,
} from '../utils/eventLayout';
import {
  buildTimeModeFromInspectorFields,
  extractEditableDates,
  prepareInspectorSaveItem,
  sanitizeBuffers,
  validateInspectorFields,
} from '../utils/inspector';
import {
  applyDeleteItemOp,
  applyNudgeItemOp,
  applyToggleCompleteOp,
  applyUpdateItemOp,
  resolveSelectedItem,
} from '../utils/occurrenceOps';
import { computeContextRibbonSpans } from '../utils/ribbonLayout';
import { MONDAY_24H } from './fixtures/locale';

const WEB_ROOT = resolve(__dirname, '../..');
const SRC_ROOT = resolve(__dirname, '..');
const WASM_PATH = resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm');
const wasmBytes = readFileSync(WASM_PATH);
const ANCHOR_DATE = '2026-12-07';

const COLLAPSED_QH_CONFIG: QuietHoursConfig = {
  startMin: 0,
  endMin: 360,
  collapsed: true,
  seamPx: 28,
  pxPerHour: 64,
};

const EXPANDED_QH_CONFIG: QuietHoursConfig = {
  ...COLLAPSED_QH_CONFIG,
  collapsed: false,
  seamPx: 0,
};

async function createTestBridge(
  seedItems: CalendarItem[] = createDemoSeed(ANCHOR_DATE),
): Promise<CoreBridge> {
  return CoreBridge.create({ readLocale: MONDAY_24H,
    wasmBytes,
    storage: createMemoryStorage(),
    seedItems,
  });
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.expo') {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe('Adversarial QA: Recurring Occurrence Editing, Nudging & Deleting', () => {
  const bridges: CoreBridge[] = [];

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
  });

  it('emits synthetic occurrence id with recurrenceMasterId + originalStartUtc for seed-standup-master on Mon 2026-12-07', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const monday = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const standup = monday.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(standup).toBeDefined();
    if (!standup) return;

    expect(standup.isRecurring).toBe(true);
    expect(standup.item.id).toBe('seed-standup-master::2026-12-07T16:30:00Z');
    expect(standup.item.recurrenceMasterId).toBe('seed-standup-master');
    expect(standup.item.originalStartUtc).toBe('2026-12-07T16:30:00Z');
    expect(standup.item.rrule).toBeNull();
    expect(bridge.getItem(standup.item.id)).toBeNull();

    const selected = resolveSelectedItem(bridge, standup.item);
    expect(selected.id).toBe(standup.item.id);
    expect(selected.recurrenceMasterId).toBe('seed-standup-master');
    expect(selected.originalStartUtc).toBe('2026-12-07T16:30:00Z');
  });

  it('editing or nudging an un-overridden occurrence creates a single override without duplicating or mutating other occurrences', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const monBefore = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandup = monBefore.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(monStandup).toBeDefined();
    if (!monStandup) return;

    // First nudge +15m (08:30 -> 08:45)
    const nudge1 = applyNudgeItemOp(
      bridge,
      monStandup.item.id,
      15,
      monStandup.item,
      1000,
      DEFAULT_VIEW_TZ,
    );
    expect(nudge1).not.toBeNull();

    // Second nudge +15m even if caller still holds the original synthetic ID -> must update in-place, not duplicate!
    const nudge2 = applyNudgeItemOp(
      bridge,
      monStandup.item.id,
      15,
      {
        ...monStandup.item,
        timeMode: shiftTimeModeByMinutes(monStandup.item.timeMode, 15),
      },
      2000,
      DEFAULT_VIEW_TZ,
    );
    expect(nudge2).not.toBeNull();

    const monAfter = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandups = monAfter.timedItems.filter(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(monStandups).toHaveLength(1);
    expect(monStandups[0].startLabel).toBe('09:00');
    expect(monStandups[0].endLabel).toBe('09:30');
    expect(monStandups[0].item.originalStartUtc).toBe('2026-12-07T16:30:00Z');

    // Next Monday (2026-12-14) must remain untouched at 08:30!
    const nextMon = bridge.projectDay('2026-12-14', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const nextStandup = nextMon.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(nextStandup?.startLabel).toBe('08:30');
    expect(bridge.getItem('seed-standup-master')?.rrule).toContain('FREQ=WEEKLY');
  });

  it('toggling completion on a recurring occurrence only completes that occurrence', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const monBefore = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandup = monBefore.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    )!;

    applyToggleCompleteOp(bridge, monStandup.item.id, monStandup.item, 1500, DEFAULT_VIEW_TZ);

    const monAfter = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monAfterStandup = monAfter.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(monAfterStandup?.item.isCompleted).toBe(true);

    const nextMon = bridge.projectDay('2026-12-14', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const nextStandup = nextMon.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(nextStandup?.item.isCompleted).toBe(false);
  });

  it('deleting an un-overridden OR already-overridden recurring occurrence cancels only that occurrence (never resurrects master) and restores on Undo', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    // 1. Delete un-overridden Monday occurrence
    const monBefore = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandup = monBefore.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    )!;

    applyDeleteItemOp(bridge, monStandup.item.id, monStandup.item, 1000, DEFAULT_VIEW_TZ);
    const monAfterDelete = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    expect(
      monAfterDelete.timedItems.some(
        (t) => t.item.recurrenceMasterId === 'seed-standup-master',
      ),
    ).toBe(false);

    // 2. Delete ALREADY-overridden Wednesday occurrence ('seed-standup-override-wed')
    const wedBefore = bridge.projectDay('2026-12-09', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const wedOverride = wedBefore.timedItems.find(
      (t) => t.item.id === 'seed-standup-override-wed',
    );
    expect(wedOverride).toBeDefined();
    if (!wedOverride) return;

    applyDeleteItemOp(bridge, wedOverride.item.id, wedOverride.item, 2000, DEFAULT_VIEW_TZ);
    const wedAfterDelete = bridge.projectDay('2026-12-09', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    // CRITICAL: Must NOT resurrect the original 08:30 standup from master!
    expect(
      wedAfterDelete.timedItems.some(
        (t) => t.item.recurrenceMasterId === 'seed-standup-master',
      ),
    ).toBe(false);

    // 3. Undo Wednesday delete -> restores the override intact
    bridge.undo(2500);
    const wedAfterUndo = bridge.projectDay('2026-12-09', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const restoredWed = wedAfterUndo.timedItems.find(
      (t) => t.item.id === 'seed-standup-override-wed',
    );
    expect(restoredWed?.startLabel).toBe('09:30');
    expect(restoredWed?.item.title).toBe('Studio Standup (Extended Q&A)');

    // 4. Next week's occurrences remain unaffected
    const nextWed = bridge.projectDay('2026-12-16', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    expect(
      nextWed.timedItems.some(
        (t) => t.item.recurrenceMasterId === 'seed-standup-master',
      ),
    ).toBe(true);
  });

  it('nudge then delete on Monday occurrence cancels it cleanly without resurrecting master', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const mon = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandup = mon.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    )!;

    applyNudgeItemOp(bridge, monStandup.item.id, 30, monStandup.item, 1000, DEFAULT_VIEW_TZ);
    const monNudged = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const nudgedItem = monNudged.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    )!;
    expect(nudgedItem.startLabel).toBe('09:00');

    applyDeleteItemOp(bridge, nudgedItem.item.id, nudgedItem.item, 2000, DEFAULT_VIEW_TZ);
    const monDeleted = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    expect(
      monDeleted.timedItems.some(
        (t) => t.item.recurrenceMasterId === 'seed-standup-master',
      ),
    ).toBe(false);
  });

  it('switching an occurrence override from FixedUtc to FloatingLocal replaces the occurrence cleanly', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const mon = bridge.projectDay('2026-12-07', DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    const monStandup = mon.timedItems.find(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    )!;

    const edited: CalendarItem = {
      ...monStandup.item,
      title: 'Standup (Local Travel Override)',
      timeMode: convertItemTimeMode(
        monStandup.item.timeMode,
        'floatingLocal',
        DEFAULT_VIEW_TZ,
      ),
    };
    applyUpdateItemOp(bridge, edited, 1000, DEFAULT_VIEW_TZ);

    const tokyoMon = bridge.projectDay('2026-12-07', 'Asia/Tokyo', COLLAPSED_QH_CONFIG);
    const matches = tokyoMon.timedItems.filter(
      (t) => t.item.recurrenceMasterId === 'seed-standup-master',
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].isFloating).toBe(true);
    expect(matches[0].startLabel).toBe('08:30');
    expect(matches[0].item.title).toBe('Standup (Local Travel Override)');
  });
});

describe('Adversarial QA: ItemInspector Form Guards & Edge Cases', () => {
  const bridges: CoreBridge[] = [];

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
  });

  it('ItemInspector.tsx has no duplicate StyleSheet or component exports', () => {
    const content = readFileSync(
      resolve(SRC_ROOT, 'components/ItemInspector.tsx'),
      'utf8',
    );
    const exportMatches = content.match(/export function ItemInspector/g) ?? [];
    const stylesMatches = content.match(/const styles = StyleSheet\.create/g) ?? [];
    expect(exportMatches).toHaveLength(1);
    expect(stylesMatches).toHaveLength(1);
  });

  it('guards endTime <= startTime, invalid dates (2026-02-30, abc), AllDay endDate < startDate, buffers 0..=720, and empty title without throwing Rust errors', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const baseDraft: CalendarItem = {
      id: createItemId('qa-insp'),
      calendarId: 'tokizora-local',
      externalId: null,
      icalUid: null,
      kind: 'event',
      title: '   ',
      notes: '',
      location: '',
      timeMode: { kind: 'unscheduled' },
      buffers: { prepMin: -20, travelMin: 1200, recoveryMin: 15.6 },
      rrule: 'FREQ=DAILY',
      recurrenceMasterId: null,
      originalStartUtc: null,
      isCancelled: false,
      isCompleted: false,
      checklist: [],
      colorHex: '#7C9EF8',
      syncState: 'localOnly',
    };

    // 1. End time earlier than start time + empty title + out-of-range buffers
    expect(
      validateInspectorFields({
        scheduleKind: 'fixedUtc',
        dateStr: '2026-12-07',
        endDateStr: '2026-12-07',
        startTimeStr: '14:00',
        endTimeStr: '13:00',
      }),
    ).not.toBeNull();

    const savedTimed = prepareInspectorSaveItem(baseDraft, {
      scheduleKind: 'fixedUtc',
      dateStr: '2026-12-07',
      endDateStr: '2026-12-07',
      startTimeStr: '14:00',
      endTimeStr: '13:00',
      viewTz: DEFAULT_VIEW_TZ,
      fallbackDate: ANCHOR_DATE,
    });
    expect(savedTimed.title).toBe('Untitled item');
    expect(savedTimed.buffers).toEqual({
      prepMin: 0,
      travelMin: 720,
      recoveryMin: 16,
    });
    expect(() =>
      bridge.applyCommand({ kind: 'createItem', item: savedTimed }, 1000),
    ).not.toThrow();

    // 2. Invalid dates '2026-02-30' and 'abc'
    expect(
      validateInspectorFields({
        scheduleKind: 'floatingLocal',
        dateStr: '2026-02-30',
        endDateStr: '2026-02-30',
        startTimeStr: '09:00',
        endTimeStr: '10:00',
      }),
    ).not.toBeNull();
    expect(
      validateInspectorFields({
        scheduleKind: 'floatingLocal',
        dateStr: 'abc',
        endDateStr: 'abc',
        startTimeStr: '09:00',
        endTimeStr: '10:00',
      }),
    ).not.toBeNull();

    const savedInvalidDate = prepareInspectorSaveItem(
      { ...baseDraft, id: createItemId('qa-insp-baddate'), rrule: null },
      {
        scheduleKind: 'floatingLocal',
        dateStr: '2026-02-30',
        endDateStr: 'abc',
        startTimeStr: 'bad',
        endTimeStr: 'bad',
        viewTz: DEFAULT_VIEW_TZ,
        fallbackDate: ANCHOR_DATE,
      },
    );
    expect(() =>
      bridge.applyCommand({ kind: 'createItem', item: savedInvalidDate }, 2000),
    ).not.toThrow();

    // 3. AllDay with endDate < startDate
    expect(
      validateInspectorFields({
        scheduleKind: 'allDay',
        dateStr: '2026-12-12',
        endDateStr: '2026-12-08',
        startTimeStr: '09:00',
        endTimeStr: '10:00',
      }),
    ).not.toBeNull();

    const savedAllDay = prepareInspectorSaveItem(
      { ...baseDraft, id: createItemId('qa-insp-allday'), kind: 'context', rrule: null },
      {
        scheduleKind: 'allDay',
        dateStr: '2026-12-12',
        endDateStr: '2026-12-08',
        startTimeStr: '09:00',
        endTimeStr: '10:00',
        viewTz: DEFAULT_VIEW_TZ,
        fallbackDate: ANCHOR_DATE,
      },
    );
    expect(savedAllDay.timeMode).toEqual({
      kind: 'allDay',
      startDate: '2026-12-12',
      endDate: '2026-12-12',
    });
    expect(() =>
      bridge.applyCommand({ kind: 'createItem', item: savedAllDay }, 3000),
    ).not.toThrow();

    // 4. Switching FixedUtc -> FloatingLocal -> AllDay -> Unscheduled & clearing rrule when unscheduled
    const asFloating = prepareInspectorSaveItem(savedTimed, {
      scheduleKind: 'floatingLocal',
      dateStr: '2026-12-07',
      endDateStr: '2026-12-07',
      startTimeStr: '09:00',
      endTimeStr: '10:00',
      viewTz: DEFAULT_VIEW_TZ,
      fallbackDate: ANCHOR_DATE,
    });
    expect(asFloating.timeMode.kind).toBe('floatingLocal');
    expect(() =>
      bridge.applyCommand({ kind: 'updateItem', item: asFloating }, 3500),
    ).not.toThrow();

    const asUnscheduled = prepareInspectorSaveItem(asFloating, {
      scheduleKind: 'unscheduled',
      dateStr: '2026-12-07',
      endDateStr: '2026-12-07',
      startTimeStr: '09:00',
      endTimeStr: '10:00',
      viewTz: DEFAULT_VIEW_TZ,
      fallbackDate: ANCHOR_DATE,
    });
    expect(asUnscheduled.timeMode).toEqual({ kind: 'unscheduled' });
    expect(asUnscheduled.rrule).toBeNull();
    expect(() =>
      bridge.applyCommand({ kind: 'updateItem', item: asUnscheduled }, 4000),
    ).not.toThrow();

    const extracted = extractEditableDates(
      savedAllDay.timeMode,
      DEFAULT_VIEW_TZ,
      ANCHOR_DATE,
    );
    expect(extracted.scheduleKind).toBe('allDay');
    expect(sanitizeBuffers({ prepMin: Number.NaN, travelMin: -1, recoveryMin: 999 })).toEqual({
      prepMin: 0,
      travelMin: 0,
      recoveryMin: 720,
    });
  });

  it('guards FixedUtc save across spring-forward DST gap (2026-03-08 02:30-03:00 LA) without Rust InvalidTimeRange', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    const tm = buildTimeModeFromInspectorFields({
      scheduleKind: 'fixedUtc',
      dateStr: '2026-03-08',
      endDateStr: '2026-03-08',
      startTimeStr: '02:30',
      endTimeStr: '03:00',
      viewTz: 'America/Los_Angeles',
      fallbackDate: '2026-03-08',
    });
    expect(tm.kind).toBe('fixedUtc');
    if (tm.kind !== 'fixedUtc') return;
    expect(Date.parse(tm.endUtc)).toBeGreaterThan(Date.parse(tm.startUtc));

    const item: CalendarItem = {
      id: 'qa-dst-gap',
      calendarId: 'tokizora-local',
      externalId: null,
      icalUid: null,
      kind: 'event',
      title: 'DST Gap Save',
      notes: '',
      location: '',
      timeMode: tm,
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
    expect(() =>
      bridge.applyCommand({ kind: 'createItem', item }, 1000),
    ).not.toThrow();
  });
});

describe('Adversarial QA: Web Flexbox, EventCard Wings, Typography & Context Ribbons', () => {
  const bridges: CoreBridge[] = [];

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
  });

  it('ensures raw HTML <div> wrappers in TimeGrid.tsx and TbdDrawer.tsx declare explicit web flex properties', () => {
    const timeGridSrc = readFileSync(
      resolve(SRC_ROOT, 'components/TimeGrid.tsx'),
      'utf8',
    );
    expect(timeGridSrc).toContain("display: 'flex'");
    expect(timeGridSrc).toContain("flexDirection: 'column'");
    expect(timeGridSrc).toContain("position: 'relative'");
    expect(timeGridSrc).toContain('flex: 1');
    expect(timeGridSrc).toContain('minWidth: 0');

    const tbdDrawerSrc = readFileSync(
      resolve(SRC_ROOT, 'components/TbdDrawer.tsx'),
      'utf8',
    );
    expect(tbdDrawerSrc).toContain("display: 'flex'");
    expect(tbdDrawerSrc).toContain("flexDirection: 'column'");
    expect(tbdDrawerSrc).toContain('minWidth: 0');
  });

  it('renders EventCard with all 3 buffers (15m prep, 25m travel, 15m recovery) without overlap on both 60m and 15m events', async () => {
    const bridge = await createTestBridge([
      {
        id: 'qa-all-wings-60m',
        calendarId: 'tokizora-local',
        externalId: null,
        icalUid: null,
        kind: 'event',
        title: 'All Wings 60m',
        notes: '',
        location: 'Room 1',
        timeMode: buildTimeModeForSlot(
          ANCHOR_DATE,
          10 * 60,
          60,
          'floatingLocal',
          DEFAULT_VIEW_TZ,
        ),
        buffers: { prepMin: 15, travelMin: 25, recoveryMin: 15 },
        rrule: null,
        recurrenceMasterId: null,
        originalStartUtc: null,
        isCancelled: false,
        isCompleted: false,
        checklist: [],
        colorHex: '#64D2C5',
        syncState: 'localOnly',
      },
      {
        id: 'qa-all-wings-15m',
        calendarId: 'tokizora-local',
        externalId: null,
        icalUid: null,
        kind: 'event',
        title: 'Short 15m Check-in',
        notes: '',
        location: '',
        timeMode: buildTimeModeForSlot(
          ANCHOR_DATE,
          14 * 60,
          15,
          'floatingLocal',
          DEFAULT_VIEW_TZ,
        ),
        buffers: { prepMin: 15, travelMin: 25, recoveryMin: 15 },
        rrule: null,
        recurrenceMasterId: null,
        originalStartUtc: null,
        isCancelled: false,
        isCompleted: false,
        checklist: [],
        colorHex: '#64D2C5',
        syncState: 'localOnly',
      },
    ]);
    bridges.push(bridge);

    const day = bridge.projectDay(ANCHOR_DATE, DEFAULT_VIEW_TZ, COLLAPSED_QH_CONFIG);
    for (const id of ['qa-all-wings-60m', 'qa-all-wings-15m']) {
      const projected = day.timedItems.find((t) => t.item.id === id);
      expect(projected).toBeDefined();
      if (!projected) continue;

      const geo = computeEventCardGeometry(projected);
      expect(geo.prepSpan).not.toBeNull();
      expect(geo.travelSpan).not.toBeNull();
      expect(geo.recoverySpan).not.toBeNull();
      if (!geo.prepSpan || !geo.travelSpan || !geo.recoverySpan) continue;

      // Strictly monotonic non-overlapping vertical stack: prep -> travel -> core -> recovery
      expect(geo.prepSpan.topOffset).toBe(0);
      expect(geo.prepSpan.topOffset + geo.prepSpan.heightPx).toBeCloseTo(
        geo.travelSpan.topOffset,
        5,
      );
      expect(geo.travelSpan.topOffset + geo.travelSpan.heightPx).toBeCloseTo(
        geo.coreTopOffset,
        5,
      );
      expect(geo.coreHeight).toBeGreaterThanOrEqual(MIN_CORE_CARD_HEIGHT_PX);
      expect(geo.recoverySpan.topOffset).toBeGreaterThanOrEqual(
        geo.coreTopOffset + geo.coreHeight - 1e-6,
      );
      expect(
        geo.recoverySpan.topOffset + geo.recoverySpan.heightPx,
      ).toBeLessThanOrEqual(geo.outerHeight + 1e-6);
    }
  });

  it('enforces editorialFont strictly on editorial anchors and tabular-nums on numeric readouts', () => {
    const disallowedIn = [
      'components/TimeGrid.tsx',
      'components/EventCard.tsx',
      'components/MonthGrid.tsx',
      'components/ContextRibbon.tsx',
      'components/ItemInspector.tsx',
      'components/QuickAddModal.tsx',
      'components/BulkShiftBar.tsx',
    ];
    for (const rel of disallowedIn) {
      const src = readFileSync(resolve(SRC_ROOT, rel), 'utf8');
      expect(src).not.toContain('editorialFont');
    }

    // Tabular nums present on gutters, timestamps, durations, buffer badges, and countdowns
    for (const rel of [
      'components/TimeGrid.tsx',
      'components/EventCard.tsx',
      'components/MonthGrid.tsx',
      'components/TopBar.tsx',
      'components/BulkShiftBar.tsx',
      'components/TbdDrawer.tsx',
      'components/ItemInspector.tsx',
    ]) {
      const src = readFileSync(resolve(SRC_ROOT, rel), 'utf8');
      expect(src).toMatch(/tabularNumsStyle|tabular-nums/);
    }
  });

  it('splits a multi-day Context ribbon spanning Fri -> Tue cleanly across MonthGrid week boundaries without mystery dots', async () => {
    const crossWeekCtx: CalendarItem = {
      id: 'ctx-fri-tue',
      calendarId: 'tokizora-local',
      externalId: null,
      icalUid: null,
      kind: 'context',
      title: 'Kyoto Field Research (Fri–Tue)',
      notes: '',
      location: 'Kyoto',
      timeMode: {
        kind: 'allDay',
        startDate: '2026-12-11', // Friday
        endDate: '2026-12-15', // Tuesday
      },
      buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
      rrule: null,
      recurrenceMasterId: null,
      originalStartUtc: null,
      isCancelled: false,
      isCompleted: false,
      checklist: [],
      colorHex: '#E8C87A',
      syncState: 'localOnly',
    };

    const bridge = await createTestBridge([
      ...createDemoSeed(ANCHOR_DATE),
      crossWeekCtx,
    ]);
    bridges.push(bridge);

    const range = bridge.projectRange(
      '2026-12-07',
      '2027-01-03',
      DEFAULT_VIEW_TZ,
      COLLAPSED_QH_CONFIG,
    );
    expect(range.days).toHaveLength(28);

    const week1 = range.days.slice(0, 7); // 2026-12-07 (Mon) .. 2026-12-13 (Sun)
    const week2 = range.days.slice(7, 14); // 2026-12-14 (Mon) .. 2026-12-20 (Sun)

    const w1Spans = computeContextRibbonSpans(week1, [crossWeekCtx]);
    expect(w1Spans).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ id: 'ctx-fri-tue' }),
        startIndex: 4, // Friday
        spanCount: 3, // Fri, Sat, Sun
      }),
    ]);

    const w2Spans = computeContextRibbonSpans(week2, [crossWeekCtx]);
    expect(w2Spans).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ id: 'ctx-fri-tue' }),
        startIndex: 0, // Monday
        spanCount: 2, // Mon, Tue
      }),
    ]);

    // Zero untitled mystery dots: MonthGrid renders title + timeLabel
    const rollingSrc = readFileSync(
      resolve(SRC_ROOT, 'components/MonthGrid.tsx'),
      'utf8',
    );
    expect(rollingSrc).toContain('pill.timeLabel');
    expect(rollingSrc).toContain('shownTitle(pill.item)');
  });
});

describe('Adversarial QA: Date/Time, Quiet Hours, DST & Empty BulkShift', () => {
  const bridges: CoreBridge[] = [];

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
  });

  it('shifts FixedUtc and FloatingLocal across midnight forward and backward', () => {
    // FixedUtc forward: 23:30 + 45m -> next day 00:15
    expect(
      shiftTimeModeByMinutes(
        {
          kind: 'fixedUtc',
          startUtc: '2026-12-07T23:30:00Z',
          endUtc: '2026-12-08T00:00:00Z',
        },
        45,
      ),
    ).toEqual({
      kind: 'fixedUtc',
      startUtc: '2026-12-08T00:15:00Z',
      endUtc: '2026-12-08T00:45:00Z',
    });

    // FixedUtc backward: 00:15 - 30m -> previous day 23:45
    expect(
      shiftTimeModeByMinutes(
        {
          kind: 'fixedUtc',
          startUtc: '2026-12-08T00:15:00Z',
          endUtc: '2026-12-08T01:15:00Z',
        },
        -30,
      ),
    ).toEqual({
      kind: 'fixedUtc',
      startUtc: '2026-12-07T23:45:00Z',
      endUtc: '2026-12-08T00:45:00Z',
    });

    // FloatingLocal forward across year boundary: 2026-12-31 23:30 + 45m -> 2027-01-01 00:15
    expect(
      shiftTimeModeByMinutes(
        {
          kind: 'floatingLocal',
          startLocal: '2026-12-31T23:30:00',
          endLocal: '2027-01-01T00:30:00',
          originTz: 'Asia/Tokyo',
        },
        45,
      ),
    ).toEqual({
      kind: 'floatingLocal',
      startLocal: '2027-01-01T00:15:00',
      endLocal: '2027-01-01T01:15:00',
      originTz: 'Asia/Tokyo',
    });

    // FloatingLocal backward across year boundary: 2027-01-01 00:15 - 30m -> 2026-12-31 23:45
    expect(
      shiftTimeModeByMinutes(
        {
          kind: 'floatingLocal',
          startLocal: '2027-01-01T00:15:00',
          endLocal: '2027-01-01T01:15:00',
          originTz: 'Asia/Tokyo',
        },
        -30,
      ),
    ).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-12-31T23:45:00',
      endLocal: '2027-01-01T00:45:00',
      originTz: 'Asia/Tokyo',
    });
  });

  it('maintains minuteToGridY <-> gridYToMinute invariants across collapsed/expanded quiet hours and out-of-range inputs', () => {
    const collapsed: QuietHoursSummary = {
      startMin: 0,
      endMin: 360,
      collapsed: true,
      seamPx: 28,
      gridStartMin: 360,
      totalGridPx: 28 + 18 * 64,
      hiddenItemCount: 0,
      label: '✦ 6 quiet hours',
    };
    const expanded: QuietHoursSummary = {
      ...collapsed,
      collapsed: false,
      seamPx: 0,
      gridStartMin: 0,
      totalGridPx: 24 * 64,
    };

    // Boundary minutes in collapsed mode
    expect(minuteToGridY(0, collapsed, 64)).toBe(0);
    expect(minuteToGridY(360, collapsed, 64)).toBe(28);
    expect(minuteToGridY(720, collapsed, 64)).toBe(28 + 6 * 64);
    expect(minuteToGridY(1440, collapsed, 64)).toBe(28 + 18 * 64);

    for (const min of [0, 360, 720]) {
      const yCollapsed = minuteToGridY(min, collapsed, 64);
      expect(gridYToMinute(yCollapsed, collapsed, 64, 15)).toBe(min);
      const yExpanded = minuteToGridY(min, expanded, 64);
      expect(gridYToMinute(yExpanded, expanded, 64, 15)).toBe(min);
    }
    expect(gridYToMinute(minuteToGridY(1440, collapsed, 64), collapsed, 64, 15)).toBe(1425);
    expect(gridYToMinute(minuteToGridY(1440, expanded, 64), expanded, 64, 15)).toBe(1425);

    // Negative, oversized, and NaN inputs clamp cleanly
    expect(gridYToMinute(-250, collapsed, 64, 15)).toBe(0);
    expect(gridYToMinute(999_999, collapsed, 64, 15)).toBe(1425);
    expect(gridYToMinute(Number.NaN, collapsed, 64, 15)).toBe(0);
    expect(minuteToGridY(Number.NaN, collapsed, 64)).toBe(0);
  });

  it('converts TimeModes across DST transition dates (2026-03-08, 2026-11-01) and LA/Tokyo/UTC without invalid ranges', async () => {
    const bridge = await createTestBridge([]);
    bridges.push(bridge);

    // Spring-forward gap: 2026-03-08 02:30-03:00 in America/Los_Angeles
    const gapSlot = buildTimeModeForSlot(
      '2026-03-08',
      2 * 60 + 30,
      30,
      'fixedUtc',
      'America/Los_Angeles',
    );
    expect(gapSlot.kind).toBe('fixedUtc');
    if (gapSlot.kind === 'fixedUtc') {
      expect(Date.parse(gapSlot.endUtc)).toBeGreaterThan(Date.parse(gapSlot.startUtc));
    }

    const gapConvert = convertItemTimeMode(
      {
        kind: 'floatingLocal',
        startLocal: '2026-03-08T02:30:00',
        endLocal: '2026-03-08T03:00:00',
        originTz: 'America/Los_Angeles',
      },
      'fixedUtc',
      'America/Los_Angeles',
    );
    expect(gapConvert.kind).toBe('fixedUtc');
    if (gapConvert.kind === 'fixedUtc') {
      expect(Date.parse(gapConvert.endUtc)).toBeGreaterThanOrEqual(
        Date.parse(gapConvert.startUtc),
      );
    }

    // Fall-back day: 2026-11-01 01:30-02:30 in America/Los_Angeles
    const fallBack = buildTimeModeForSlot(
      '2026-11-01',
      1 * 60 + 30,
      60,
      'fixedUtc',
      'America/Los_Angeles',
    );
    const asFloating = convertItemTimeMode(fallBack, 'floatingLocal', 'America/Los_Angeles');
    expect(asFloating).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-11-01T01:30:00',
      endLocal: '2026-11-01T02:30:00',
      originTz: 'America/Los_Angeles',
    });

    // Cross-timezone conversion LA -> Tokyo -> UTC
    const laFixed = buildTimeModeForSlot(
      '2026-03-08',
      10 * 60,
      60,
      'fixedUtc',
      'America/Los_Angeles',
    );
    // 10:00 PDT (UTC-7) = 17:00 UTC = 2026-03-09 02:00 JST
    const tokyoFloating = convertItemTimeMode(laFixed, 'floatingLocal', 'Asia/Tokyo');
    expect(tokyoFloating).toEqual({
      kind: 'floatingLocal',
      startLocal: '2026-03-09T02:00:00',
      endLocal: '2026-03-09T03:00:00',
      originTz: 'Asia/Tokyo',
    });

    // Ensure Rust accepts all converted items
    for (const [idx, timeMode] of [gapSlot, gapConvert, fallBack, tokyoFloating].entries()) {
      expect(() =>
        bridge.applyCommand(
          {
            kind: 'createItem',
            item: {
              id: `dst-item-${idx}`,
              calendarId: 'tokizora-local',
              externalId: null,
              icalUid: null,
              kind: 'event',
              title: `DST ${idx}`,
              notes: '',
              location: '',
              timeMode,
              buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
              rrule: null,
              recurrenceMasterId: null,
              originalStartUtc: null,
              isCancelled: false,
              isCompleted: false,
              checklist: [],
              colorHex: '#7C9EF8',
              syncState: 'localOnly',
            },
          },
          1000 + idx,
        ),
      ).not.toThrow();
    }
  });

  it('handles BulkShift when 0 items match (empty day) as a clean no-op with no stuck countdown', async () => {
    const bridge = await createTestBridge();
    bridges.push(bridge);

    // Saturday 2026-12-26 has neither one-off items nor Mon/Wed/Fri recurring standups
    const res = bridge.bulkShiftRemaining(
      '2026-12-26',
      0,
      30,
      DEFAULT_VIEW_TZ,
      50_000,
    );
    expect(res.affectedIds).toEqual([]);
    expect(res.pendingSyncCount).toBe(0);
    expect(res.pendingSyncDeadlineMs).toBeNull();
    expect(res.canUndo).toBe(false);
    expect(bridge.pendingSyncCount()).toBe(0);
    expect(bridge.nextSyncDeadlineMs() ?? null).toBeNull();

    // Friday 2026-12-25 has the recurring standup, which bulkShiftRemaining materializes & shifts
    const recurringShift = bridge.bulkShiftRemaining(
      '2026-12-25',
      0,
      30,
      DEFAULT_VIEW_TZ,
      60_000,
    );
    expect(recurringShift.affectedIds).toEqual([
      'seed-standup-master::2026-12-25T16:30:00Z',
    ]);
    expect(recurringShift.canUndo).toBe(true);
  });
});

describe('Adversarial QA: Static Architectural & Bundle Checks', () => {
  it('imports tokizora_wasm ONLY inside apps/web/src/bridge/ (runtime import in WasmCoreTransport.ts)', () => {
    const files = [
      resolve(WEB_ROOT, 'App.tsx'),
      ...collectSourceFiles(SRC_ROOT),
    ];
    for (const filePath of files) {
      const rel = relative(WEB_ROOT, filePath);
      if (rel.startsWith('src/wasm/')) {
        continue;
      }
      const content = readFileSync(filePath, 'utf8');
      const importsWasm =
        /from\s+['"][^'"]*tokizora_wasm['"]/.test(content) ||
        /require\(\s*['"][^'"]*tokizora_wasm['"]\s*\)/.test(content);
      if (rel === 'src/bridge/WasmCoreTransport.ts') {
        expect(importsWasm).toBe(true);
      } else if (rel.startsWith('src/bridge/')) {
        continue;
      } else {
        expect(importsWasm, `Unexpected tokizora_wasm import in ${rel}`).toBe(false);
      }
    }
  });

  it('contains zero raw import.meta and zero node:fs/fs imports across all non-test app files', () => {
    const files = [
      resolve(WEB_ROOT, 'App.tsx'),
      ...collectSourceFiles(SRC_ROOT),
    ];
    for (const filePath of files) {
      const rel = relative(WEB_ROOT, filePath);
      if (rel.includes('__tests__') || rel.endsWith('.test.ts') || rel.endsWith('.test.tsx')) {
        continue;
      }
      const content = readFileSync(filePath, 'utf8');
      expect(content, `Raw import.meta found in ${rel}`).not.toContain('import.meta');
      expect(
        content,
        `node:fs or fs import found in ${rel}`,
      ).not.toMatch(/from\s+['"](node:)?fs['"]|require\(\s*['"](node:)?fs['"]\s*\)/);
    }
  });
});
