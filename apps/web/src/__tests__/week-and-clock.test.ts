import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  WasmCoreTransport,
  createMemoryStorage,
  toAsyncTransport,
  type CalendarItem,
  type DeviceLocale,
  type WeekStart,
} from '../bridge';
import { fetchViewSnapshot } from '../hooks/useTokizoraEngine';
import { clockText, formatClock, formatClockShort, isHour12, parseClockInput, setClock } from '../utils/clock';
import { convertZonedHourToTimezone, formatFixedUtcInTimezone, getWeekDates, getWeekStartOf } from '../utils/dates';
import { readDeviceLocale, weekStartFromFirstDay } from '../utils/deviceLocale';
import { dragLabel } from '../utils/eventDrag';
import { describeBackup, formatStamp } from '../utils/backupText';
import { isNoopPreferencePatch, setPreferencesCommand } from '../utils/layers';
import { MONDAY_24H, SATURDAY_24H, SUNDAY_12H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const TZ = 'America/Los_Angeles';
/** Thursday 2026-12-10 08:00 in Los Angeles. */
const NOW = Date.parse('2026-12-10T16:00:00Z');
const QUIET = { startMin: 0, endMin: 360, collapsed: true, seamPx: 28, pxPerHour: 64 };

const STARTS: { weekStart: WeekStart; locale: () => DeviceLocale; first: string; monthFrom: string; monthTo: string; header: string[]; nextWeek: string }[] = [
  { weekStart: 'monday', locale: MONDAY_24H, first: '2026-12-07', monthFrom: '2026-11-30', monthTo: '2027-01-03', header: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], nextWeek: '2026-12-14' },
  { weekStart: 'sunday', locale: SUNDAY_12H, first: '2026-12-06', monthFrom: '2026-11-29', monthTo: '2027-01-02', header: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], nextWeek: '2026-12-13' },
  { weekStart: 'saturday', locale: SATURDAY_24H, first: '2026-12-05', monthFrom: '2026-11-28', monthTo: '2027-01-01', header: ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI'], nextWeek: '2026-12-12' },
];

function event(id: string, start: string, end: string): CalendarItem {
  return {
    id, calendarId: 'local', externalId: null, icalUid: null, kind: 'event', title: id, notes: '', location: '',
    timeMode: { kind: 'fixedUtc', startUtc: start, endUtc: end }, buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null, recurrenceMasterId: null, originalStartUtc: null, isCancelled: false, isCompleted: false, checklist: [],
    colorHex: null, syncState: 'localOnly',
  };
}

async function open(locale: () => DeviceLocale, items: CalendarItem[] = []): Promise<WasmCoreTransport> {
  return WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: items, readLocale: locale });
}

describe('the clock', () => {
  beforeEach(() => setClock(false));
  afterEach(() => setClock(false));

  it('writes times both ways, and the end of the day as midnight', () => {
    expect([0, 570, 720, 810, 1439].map((m) => formatClock(m, true))).toEqual(['12:00 AM', '9:30 AM', '12:00 PM', '1:30 PM', '11:59 PM']);
    expect([0, 570, 810, 1440].map((m) => formatClock(m, false))).toEqual(['00:00', '09:30', '13:30', '24:00']);
    expect(formatClock(1440, true)).toBe('12:00 AM');
    // Gutters and narrow cells: the hour alone when there is nothing else to say.
    expect([0, 540, 720, 840, 1350].map((m) => formatClockShort(m, true))).toEqual(['12 AM', '9 AM', '12 PM', '2 PM', '10:30 PM']);
    expect(formatClockShort(840, false)).toBe('14:00');
  });

  it('follows the one module setting every display goes through', () => {
    setClock(true);
    expect(isHour12()).toBe(true);
    expect(formatClock(810)).toBe('1:30 PM');
    expect(clockText('13:30')).toBe('1:30 PM');
    expect(clockText('13:3')).toBe('13:3'); // half typed: left as it is
    expect(dragLabel({ startMin: 810, endMin: 870 } as never)).toBe('1:30 PM–2:30 PM');
    expect(formatStamp(Date.parse('2026-12-13T09:30:00Z'), 'Asia/Tokyo')).toBe('13 Dec 2026, 6:30 PM');
    expect(describeBackup({ createdMs: null, eventCount: 1, taskCount: 0, calendarCount: 1, firstDate: null, lastDate: null }, 'UTC')).toBe('1 event, 1 calendar.');
    const companion = formatFixedUtcInTimezone({ kind: 'fixedUtc', startUtc: '2026-12-10T17:00:00Z', endUtc: '2026-12-10T18:30:00Z' }, 'Asia/Tokyo', '2026-12-10');
    expect(companion).toBe('2:00 AM–3:30 AM JST (+1d)');
    setClock(false);
    expect(dragLabel({ startMin: 810, endMin: 870 } as never)).toBe('13:30–14:30');
    expect(formatStamp(Date.parse('2026-12-13T09:30:00Z'), 'Asia/Tokyo')).toBe('13 Dec 2026, 18:30');
    expect(formatFixedUtcInTimezone({ kind: 'fixedUtc', startUtc: '2026-12-10T17:00:00Z', endUtc: '2026-12-10T18:30:00Z' }, 'Asia/Tokyo', '2026-12-10')).toBe('02:00–03:30 JST (+1d)');
  });

  it('draws a companion gutter in the other zone, half hours included', () => {
    const india = convertZonedHourToTimezone('2026-12-10', 9, 'UTC', 'Asia/Kolkata');
    expect(india.minuteOfDay).toBe(14 * 60 + 30);
    expect(formatClockShort(india.minuteOfDay, true)).toBe('2:30 PM');
    expect(formatClockShort(india.minuteOfDay, false)).toBe('14:30');
  });

  it('accepts what a person types in either style and stores HH:MM', () => {
    const typed: [string, string | null][] = [
      ['2:30 pm', '14:30'], ['2:30PM', '14:30'], ['2pm', '14:00'], ['2 p.m.', '14:00'], ['12am', '00:00'], ['12:15 pm', '12:15'],
      ['14:30', '14:30'], ['9:05', '09:05'], ['0930', '09:30'], ['930', '09:30'], ['23:59', '23:59'],
      ['', null], ['25:00', null], ['13pm', null], ['0pm', null], ['2:75', null], ['soon', null], ['2:30 xm', null],
    ];
    for (const [text, hhmm] of typed) {
      expect(parseClockInput(text), text).toBe(hhmm);
    }
  });
});

describe('what the device says', () => {
  it('turns the browser facts into a locale; only Sunday, Saturday and Monday are offered', () => {
    expect([7, 6, 1, 2, 5, 3, 4, undefined].map(weekStartFromFirstDay)).toEqual(['sunday', 'saturday', 'monday', 'monday', 'monday', 'monday', 'monday', 'monday']);
    expect(readDeviceLocale(() => ({ hour12: true, firstDay: 7 }))).toEqual({ hour12: true, weekStart: 'sunday' });
    expect(readDeviceLocale(() => ({ hour12: false }))).toEqual({ hour12: false, weekStart: 'monday' });
  });

  it('reads this runtime without throwing', () => {
    const locale = readDeviceLocale();
    expect(typeof locale.hour12).toBe('boolean');
    expect(['sunday', 'monday', 'saturday']).toContain(locale.weekStart);
  });
});

describe.each(STARTS)('weeks that start on $weekStart (real WASM)', ({ weekStart, locale, first, monthFrom, monthTo, header, nextWeek }) => {
  const open_: WasmCoreTransport[] = [];
  afterEach(() => {
    while (open_.length) open_.pop()?.dispose();
  });

  it('agree on the month header, the first cell, the week view and "next week"', async () => {
    const transport = await open(locale);
    open_.push(transport);
    const sync = toAsyncTransport(CoreBridge.fromTransport(transport));

    // Month: the engine's own weeks, and the header is what the first week's days are called.
    const month = await sync.projectMonth('2026-12', TZ, QUIET);
    expect([month.startDate, month.endDate, month.days.length]).toEqual([monthFrom, monthTo, 35]);
    const names = month.days.slice(0, 7).map((d) => new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }).toUpperCase());
    expect(names).toEqual(header);

    // Week view: the same first day, found with the one helper.
    expect(getWeekStartOf('2026-12-10', weekStart)).toBe(first);
    const snapshot = await fetchViewSnapshot(sync, '2026-12-10', 'week', await sync.syncDeviceLocale(), TZ, QUIET);
    expect(snapshot.weekStart).toBe(weekStart);
    expect(snapshot.projectedRange?.startDate).toBe(first);
    expect(snapshot.projectedRange?.days).toHaveLength(7);
    expect(getWeekDates('2026-12-10', weekStart)[0]).toBe(first);
    // Month view through the same door.
    const viaMonth = await fetchViewSnapshot(sync, '2026-12-10', 'month', await sync.syncDeviceLocale(), TZ, QUIET);
    expect(viaMonth.projectedRange?.startDate).toBe(monthFrom);

    // Quick Add: "next week" is the week that follows this one.
    const parsed = await sync.parseQuickAdd('Pottery next week', '2026-12-10T08:00:00', TZ);
    expect(parsed.tokens.find((t) => t.kind === 'date')?.label).toContain(nextWeek);
  });

  it('lets the choice in Settings win over the device, and clearing it go back', async () => {
    const transport = await open(locale);
    open_.push(transport);
    const sync = toAsyncTransport(CoreBridge.fromTransport(transport));
    const chosen: WeekStart = weekStart === 'sunday' ? 'saturday' : 'sunday';
    await sync.applyCommand(setPreferencesCommand(await sync.getEnginePreferences(), { weekStart: chosen }), NOW);
    const device = await sync.syncDeviceLocale();
    const mine = await fetchViewSnapshot(sync, '2026-12-10', 'week', device, TZ, QUIET);
    expect(mine.weekStart).toBe(chosen);
    expect(mine.projectedRange?.startDate).toBe(getWeekStartOf('2026-12-10', chosen));

    await sync.applyCommand(setPreferencesCommand(await sync.getEnginePreferences(), { weekStart: null }), NOW);
    const back = await fetchViewSnapshot(sync, '2026-12-10', 'week', device, TZ, QUIET);
    expect(back.weekStart).toBe(weekStart);
    expect(back.projectedRange?.startDate).toBe(first);
    expect((await sync.getEnginePreferences()).weekStart ?? null).toBeNull();
  });
});

describe('labels in both clock styles (real WASM)', () => {
  const items = [event('Call', '2026-12-10T21:30:00Z', '2026-12-10T22:15:00Z')];
  const open_: WasmCoreTransport[] = [];
  afterEach(() => {
    while (open_.length) open_.pop()?.dispose();
  });

  it('writes the engine labels the way the device does', async () => {
    for (const [locale, label, clock] of [[SUNDAY_12H, '1:30 PM–2:15 PM', '1:30 PM'], [MONDAY_24H, '13:30–14:15', '13:30']] as const) {
      const transport = await open(locale, items);
      open_.push(transport);
      const day = transport.projectDay('2026-12-10', TZ, QUIET);
      const [timed] = day.timedItems;
      expect(`${timed.startLabel}–${timed.endLabel}`).toBe(label);
      expect(transport.parseQuickAdd('Lunch tomorrow 1:30pm', '2026-12-10T08:00:00', TZ).summary).toContain(clock);
      const times = transport.findTime({ durationMin: 30, earliestMin: 9 * 60, latestMin: 18 * 60, days: 1 }, TZ, NOW);
      expect(times.length).toBeGreaterThan(0);
      expect(times[0].startLabel).toMatch(locale === SUNDAY_12H ? /^\d{1,2}:\d{2} [AP]M$/ : /^\d{2}:\d{2}$/);
    }
  });

  it('keeps the locale across a reset and a restore, and follows a change while open', async () => {
    let current: DeviceLocale = SUNDAY_12H();
    const transport = await open(() => current, items);
    open_.push(transport);
    const label = (): string => transport.projectDay('2026-12-10', TZ, QUIET).timedItems[0].startLabel;
    expect(label()).toBe('1:30 PM');

    // The device switches to 24-hour while the page is open; nothing changes until it is asked.
    current = MONDAY_24H();
    expect(label()).toBe('1:30 PM');
    expect(transport.syncDeviceLocale()).toEqual(MONDAY_24H());
    expect(label()).toBe('13:30');

    // The engines made afterwards start with it.
    transport.resetCalendar(items);
    expect(label()).toBe('13:30');
    const backup = transport.exportBackup(TZ, NOW);
    current = SUNDAY_12H();
    transport.syncDeviceLocale();
    transport.restoreBackup(backup.text, TZ, NOW);
    expect(label()).toBe('1:30 PM');
    expect(transport.getEnginePreferences().weekStart ?? null).toBeNull();
  });

  it('never stores what the device says', async () => {
    const storage = createMemoryStorage();
    const first = await WasmCoreTransport.create({ wasmBytes, storage, seedItems: items, readLocale: SUNDAY_12H });
    first.applyCommand(setPreferencesCommand(first.getEnginePreferences(), { weekStart: 'saturday' }), NOW);
    const saved = JSON.parse(first.exportSnapshotJson());
    expect(saved.preferences.weekStart).toBe('saturday');
    expect(JSON.stringify(saved)).not.toContain('hour12');
    first.dispose();
    const again = await WasmCoreTransport.create({ wasmBytes, storage, readLocale: MONDAY_24H });
    open_.push(again);
    expect(again.getEnginePreferences().weekStart).toBe('saturday');
    expect(again.projectDay('2026-12-10', TZ, QUIET).timedItems[0].startLabel).toBe('13:30');
  });
});

describe('preference patches', () => {
  it('treats an absent field and null as the same, and lists as lists', () => {
    const base = { syncLocalOnlyItems: false, defaultRecurrenceTzMode: 'origin' as const };
    expect(isNoopPreferencePatch(base, { weekStart: null })).toBe(true);
    expect(isNoopPreferencePatch({ ...base, weekStart: 'sunday' }, { weekStart: null })).toBe(false);
    expect(isNoopPreferencePatch({ ...base, weekStart: 'sunday' }, { weekStart: 'sunday' })).toBe(true);
    expect(isNoopPreferencePatch(base, { holidays: [] })).toBe(true);
    expect(isNoopPreferencePatch({ ...base, holidays: ['jp', 'us'] }, { holidays: ['jp', 'us'] })).toBe(true);
    expect(isNoopPreferencePatch({ ...base, holidays: ['jp', 'us'] }, { holidays: ['us', 'jp'] })).toBe(false);
    expect(isNoopPreferencePatch({ ...base, holidays: ['jp'] }, { holidays: [] })).toBe(false);
  });
});
