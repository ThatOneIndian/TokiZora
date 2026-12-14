import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CoreBridge,
  WasmCoreTransport,
  createMemoryStorage,
  toAsyncTransport,
  type CalendarItem,
  type ProjectedDay,
} from '../bridge';
import { fetchViewSnapshot } from '../hooks/useTokizoraEngine';
import { holidayLocalName, isBuiltInItem, isHolidayItem } from '../utils/builtInItems';
import { setPreferencesCommand } from '../utils/layers';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const TZ = 'UTC';
const NOW = Date.parse('2026-12-10T12:00:00Z');
const QUIET = { startMin: 0, endMin: 360, collapsed: true, seamPx: 28, pxPerHour: 64 };

function allDay(id: string, date: string): CalendarItem {
  return {
    id, calendarId: 'local', externalId: null, icalUid: null, kind: 'event', title: id, notes: '', location: '',
    timeMode: { kind: 'allDay', startDate: date, endDate: date }, buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null, recurrenceMasterId: null, originalStartUtc: null, isCancelled: false, isCompleted: false, checklist: [],
    colorHex: null, syncState: 'localOnly',
  };
}

async function open(items: CalendarItem[] = []): Promise<WasmCoreTransport> {
  return WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: items, readLocale: MONDAY_24H });
}

async function turnOn(t: WasmCoreTransport, countries: ('jp' | 'us')[]): Promise<void> {
  const current = t.getEnginePreferences();
  t.applyCommand(setPreferencesCommand(current, { holidays: countries }), NOW);
}

function dayOf(range: { days: ProjectedDay[] } | null, date: string): ProjectedDay {
  const day = range?.days.find((d) => d.date === date);
  if (!day) throw new Error(`no ${date}`);
  return day;
}

describe('built-in holidays in the web view', () => {
  it('lists both calendars off, and shows nothing until one is on', async () => {
    const t = await open();
    expect(t.listHolidayCalendars().map((c) => [c.country, c.isOn])).toEqual([['jp', false], ['us', false]]);
    const before = await fetchViewSnapshot(toAsyncTransport(t), '2027-01-01', 'month', MONDAY_24H(), TZ, QUIET);
    expect(dayOf(before.projectedRange, '2027-01-01').allDayItems).toEqual([]);
    expect(before.holidayCalendars.every((c) => !c.isOn)).toBe(true);
  });

  it('shows the English name with the Japanese one beside it, and a day both countries keep once', async () => {
    const t = await open();
    await turnOn(t, ['jp', 'us']);
    const snap = await fetchViewSnapshot(toAsyncTransport(t), '2027-01-01', 'month', MONDAY_24H(), TZ, QUIET);
    const jan1 = dayOf(snap.projectedRange, '2027-01-01').allDayItems;
    expect(jan1.map((i) => i.calendarId)).toEqual(['holidays:jp']);
    const jp = jan1[0];
    expect(jp.copies?.map((c) => c.calendarName)).toEqual(['Holidays · United States']);
    expect(jp.title).toBe("New Year's Day");
    expect(holidayLocalName(jp)).toBe('元日');
    const observed = dayOf((await fetchViewSnapshot(toAsyncTransport(t), '2027-07-05', 'month', MONDAY_24H(), TZ, QUIET)).projectedRange, '2027-07-05').allDayItems;
    expect(observed.map((i) => [i.calendarId, holidayLocalName(i)])).toEqual([['holidays:us', null]]);
    expect(snap.holidayCalendars.every((c) => c.isOn)).toBe(true);
  });

  it('knows which items are not the user\'s to change', () => {
    const own = allDay('mine', '2027-01-01');
    expect(isBuiltInItem(own)).toBe(false);
    expect(isBuiltInItem({ ...own, id: 'holidays:jp:2027-01-01:x', calendarId: 'holidays:jp' })).toBe(true);
    expect(isBuiltInItem({ ...own, calendarId: 'device:cal-1' })).toBe(true);
    expect(isHolidayItem({ ...own, calendarId: 'device:cal-1' })).toBe(false);
  });

  it('cannot be edited, deleted or created into, and nothing is stored', async () => {
    const t = await open();
    await turnOn(t, ['jp']);
    const snap = await fetchViewSnapshot(toAsyncTransport(t), '2027-01-01', 'month', MONDAY_24H(), TZ, QUIET);
    const holiday = dayOf(snap.projectedRange, '2027-01-01').allDayItems[0];
    expect(t.listItems().some((i) => i.calendarId.startsWith('holidays:'))).toBe(false);
    expect(() => t.applyCommand({ kind: 'updateItem', item: { ...holiday, title: 'Mine now' } }, NOW)).toThrow();
    expect(() => t.applyCommand({ kind: 'deleteItem', itemId: holiday.id }, NOW)).toThrow();
    expect(() => t.applyCommand({ kind: 'createItem', item: { ...holiday, id: 'copy' } }, NOW)).toThrow();
    expect(t.listItems().filter((i) => i.title === 'Mine now')).toEqual([]);
    expect(t.exportIcs({}, TZ, NOW).text).not.toContain("New Year's Day");
  });

  it('sits beside the user\'s own all-day item on the same day', async () => {
    const t = await open([allDay('Hatsumode trip', '2027-01-01')]);
    await turnOn(t, ['jp']);
    const snap = await fetchViewSnapshot(toAsyncTransport(t), '2027-01-01', 'week', MONDAY_24H(), TZ, QUIET);
    const titles = dayOf(snap.projectedRange, '2027-01-01').allDayItems.map((i) => i.title).sort();
    expect(titles).toEqual(["Hatsumode trip", "New Year's Day"].sort());
  });

  it('turns off again, one country at a time, and a backup keeps the choice', async () => {
    const t = await open();
    await turnOn(t, ['jp', 'us']);
    await turnOn(t, ['us']);
    expect(t.listHolidayCalendars().map((c) => [c.country, c.isOn])).toEqual([['jp', false], ['us', true]]);
    const bridge = await CoreBridge.create({ wasmBytes, storage: createMemoryStorage(), readLocale: MONDAY_24H });
    bridge.applyCommand(setPreferencesCommand(bridge.getEnginePreferences(), { holidays: ['jp'] }), NOW);
    const backup = bridge.exportBackup(TZ, NOW);
    bridge.applyCommand(setPreferencesCommand(bridge.getEnginePreferences(), { holidays: [] }), NOW);
    expect(bridge.listHolidayCalendars().every((c) => !c.isOn)).toBe(true);
    bridge.restoreBackup(backup.text, TZ, NOW);
    expect(bridge.listHolidayCalendars().map((c) => [c.country, c.isOn])).toEqual([['jp', true], ['us', false]]);
  });
});
