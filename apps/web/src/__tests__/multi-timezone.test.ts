import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CoreBridge,
  createMemoryStorage,
  MAX_SECONDARY_TIMEZONES,
  type CalendarItem,
} from '../bridge';
import {
  convertZonedHourToTimezone,
  formatFixedUtcInTimezone,
  formatFixedUtcStartShortInTimezone,
  getCompanionDayLabel,
  getUtcOffsetShort,
} from '../utils/dates';
import { extractEditableDates, prepareInspectorSaveItem } from '../utils/inspector';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(
  resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'),
);

async function createTestBridge() {
  const storage = createMemoryStorage();
  const bridge = await CoreBridge.create({
    readLocale: MONDAY_24H,
    wasmBytes,
    storage,
    defaultPreferences: { viewTz: 'America/Los_Angeles', secondaryTimeZones: ['Asia/Tokyo'] },
  });
  return { bridge, storage };
}

describe('Multi-Timezone Calendar & Trip Entry Workflows (Real WASM)', () => {
  it('a new calendar opens in the device zone with no companion zone and no items', async () => {
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage() });
    try {
      const device = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      expect(bridge.getPreferences().viewTz).toBe(device);
      expect(bridge.getPreferences().secondaryTimeZones).toEqual([]);
      expect(bridge.listItems()).toEqual([]);
    } finally {
      bridge.dispose();
    }
  });

  it('starts from LA with Tokyo alongside, persists multiple companion timezones, and caps/deduplicates cleanly', async () => {
    const { bridge, storage } = await createTestBridge();
    try {
      const initial = bridge.getPreferences();
      expect(initial.viewTz).toBe('America/Los_Angeles');
      expect(initial.secondaryTimeZones).toEqual(['Asia/Tokyo']);

      // Pin multiple companion zones alongside LA (dedup + exclude primary + cap at 3)
      const updated = bridge.updatePreferences({
        secondaryTimeZones: [
          'Asia/Tokyo',
          'America/Los_Angeles',
          'Europe/London',
          'Asia/Tokyo',
          'UTC',
          'Australia/Sydney',
          'Not/A_Zone',
        ],
      });
      expect(updated.secondaryTimeZones).toEqual([
        'Asia/Tokyo',
        'Europe/London',
        'UTC',
      ]);
      expect(updated.secondaryTimeZones.length).toBe(MAX_SECONDARY_TIMEZONES);

      // Reload from storage verifies persistence
      const reloaded = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
      try {
        expect(reloaded.getPreferences().secondaryTimeZones).toEqual([
          'Asia/Tokyo',
          'Europe/London',
          'UTC',
        ]);
      } finally {
        reloaded.dispose();
      }
    } finally {
      bridge.dispose();
    }
  });

  it('auto-swaps previous primary timezone into companion slot when switching primary to a pinned timezone', async () => {
    const { bridge } = await createTestBridge();
    try {
      expect(bridge.getPreferences().viewTz).toBe('America/Los_Angeles');
      expect(bridge.getPreferences().secondaryTimeZones).toEqual(['Asia/Tokyo']);

      // Switching primary to Asia/Tokyo keeps America/Los_Angeles alongside automatically
      const swapped = bridge.updatePreferences({ viewTz: 'Asia/Tokyo' });
      expect(swapped.viewTz).toBe('Asia/Tokyo');
      expect(swapped.secondaryTimeZones).toEqual(['America/Los_Angeles']);

      // Swapping back returns cleanly
      const back = bridge.updatePreferences({ viewTz: 'America/Los_Angeles' });
      expect(back.viewTz).toBe('America/Los_Angeles');
      expect(back.secondaryTimeZones).toEqual(['Asia/Tokyo']);
    } finally {
      bridge.dispose();
    }
  });

  it('converts side-by-side gutter hours accurately across PST/PDT and JST including midnight day rollovers', () => {
    // Winter (PST UTC-8 vs JST UTC+9 -> +17h difference):
    // 07:00 LA on Dec 8 -> 00:00 JST on Dec 9 (+1 day, midnight rollover)
    const winterMidnight = convertZonedHourToTimezone(
      '2026-12-08',
      7,
      'America/Los_Angeles',
      'Asia/Tokyo',
    );
    expect(winterMidnight.timeLabel).toBe('00:00');
    expect(winterMidnight.dateStr).toBe('2026-12-09');
    expect(winterMidnight.dayDelta).toBe(1);
    expect(winterMidnight.isMidnight).toBe(true);

    // 19:00 JST on Dec 8 -> 02:00 LA on Dec 8 (same day)
    const tokyoEveningToLa = convertZonedHourToTimezone(
      '2026-12-08',
      19,
      'Asia/Tokyo',
      'America/Los_Angeles',
    );
    expect(tokyoEveningToLa.timeLabel).toBe('02:00');
    expect(tokyoEveningToLa.dateStr).toBe('2026-12-08');
    expect(tokyoEveningToLa.dayDelta).toBe(0);

    // Summer (PDT UTC-7 vs JST UTC+9 -> +16h difference):
    // 08:00 LA on Jul 15 -> 00:00 JST on Jul 16 (+1 day)
    const summerMidnight = convertZonedHourToTimezone(
      '2026-07-15',
      8,
      'America/Los_Angeles',
      'Asia/Tokyo',
    );
    expect(summerMidnight.timeLabel).toBe('00:00');
    expect(summerMidnight.dateStr).toBe('2026-07-16');
    expect(summerMidnight.dayDelta).toBe(1);

    // Companion day header label reflects Japan date (noon LA Dec 8 -> 05:00 JST Dec 9)
    expect(
      getCompanionDayLabel('2026-12-08', 'America/Los_Angeles', 'Asia/Tokyo'),
    ).toBe('JST Wed 9');

    // UTC offset formatting
    expect(getUtcOffsetShort('Asia/Tokyo', new Date('2026-12-08T12:00:00Z'))).toBe('+9');
    expect(getUtcOffsetShort('America/Los_Angeles', new Date('2026-12-08T12:00:00Z'))).toBe('-8');
    expect(getUtcOffsetShort('UTC', new Date('2026-12-08T12:00:00Z'))).toBe('±0');
  });

  it('adds a Japan-time event via QuickAdd and ItemInspector without switching the primary US calendar timezone', async () => {
    const { bridge } = await createTestBridge();
    try {
      // User is in US (LA), types QuickAdd with entryTz = Asia/Tokyo
      const parsed = bridge.parseQuickAdd(
        'Shibuya Sky Sunset Dec 12 6pm 2h',
        '2026-12-08T12:00:00',
        'Asia/Tokyo',
      );
      expect(parsed.draft.title).toContain('Shibuya Sky');
      expect(parsed.draft.timeMode.kind).toBe('fixedUtc');

      bridge.applyCommand({ kind: 'createItem', item: parsed.draft }, 1000);

      // In Asia/Tokyo, it sits at exact 18:00–20:00 on Dec 12
      const tokyoDay = bridge.projectDay('2026-12-12', 'Asia/Tokyo', {
        collapsed: false,
      });
      const inTokyo = tokyoDay.timedItems.find(
        (t) => t.item.id === parsed.draft.id,
      );
      expect(inTokyo).toBeDefined();
      expect(inTokyo?.startLabel).toBe('18:00');
      expect(inTokyo?.endLabel).toBe('20:00');

      // In America/Los_Angeles, the same UTC instant projects to 01:00–03:00 on Dec 12
      const laDay = bridge.projectDay('2026-12-12', 'America/Los_Angeles', {
        collapsed: false,
      });
      const inLa = laDay.timedItems.find((t) => t.item.id === parsed.draft.id);
      expect(inLa).toBeDefined();
      expect(inLa?.startLabel).toBe('01:00');
      expect(inLa?.endLabel).toBe('03:00');

      // Cross-timezone formatter shows exact JST time from LA view
      expect(
        formatFixedUtcInTimezone(parsed.draft.timeMode, 'Asia/Tokyo', '2026-12-12'),
      ).toBe('18:00–20:00 JST');
      expect(
        formatFixedUtcStartShortInTimezone(
          parsed.draft.timeMode,
          'Asia/Tokyo',
          '2026-12-12',
        ),
      ).toBe('18:00 JST');

      // ItemInspector saving a Shinkansen train entered in Asia/Tokyo while viewing LA
      const draftTrain: CalendarItem = {
        id: 'jp-shinkansen-1',
        calendarId: 'tokizora-local',
        externalId: null,
        icalUid: null,
        kind: 'event',
        title: 'Nozomi Shinkansen to Kyoto',
        notes: 'Car 7 Seat E',
        location: 'Tokyo Station',
        timeMode: { kind: 'unscheduled' },
        buffers: { prepMin: 0, travelMin: 20, recoveryMin: 0 },
        rrule: null,
        recurrenceMasterId: null,
        originalStartUtc: null,
        isCancelled: false,
        isCompleted: false,
        checklist: [],
        colorHex: '#7C9EF8',
        syncState: 'localOnly',
      };

      const savedTrain = prepareInspectorSaveItem(draftTrain, {
        scheduleKind: 'fixedUtc',
        dateStr: '2026-12-15',
        endDateStr: '2026-12-15',
        startTimeStr: '09:30',
        endTimeStr: '11:45',
        viewTz: 'Asia/Tokyo',
        fallbackDate: '2026-12-15',
      });

      bridge.applyCommand({ kind: 'createItem', item: savedTrain }, 2000);

      // Editing it in JST shows 09:30–11:45 on 2026-12-15; in LA shows 16:30–18:45 on 2026-12-14
      const asJst = extractEditableDates(
        savedTrain.timeMode,
        'Asia/Tokyo',
        '2026-12-15',
      );
      expect(asJst.dateStr).toBe('2026-12-15');
      expect(asJst.startTimeStr).toBe('09:30');
      expect(asJst.endTimeStr).toBe('11:45');

      const asLa = extractEditableDates(
        savedTrain.timeMode,
        'America/Los_Angeles',
        '2026-12-15',
      );
      expect(asLa.dateStr).toBe('2026-12-14');
      expect(asLa.startTimeStr).toBe('16:30');
      expect(asLa.endTimeStr).toBe('18:45');
    } finally {
      bridge.dispose();
    }
  });
});
