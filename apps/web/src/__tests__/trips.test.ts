import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem, type Layer } from '../bridge';
import { describeEntryTime, describeOutsideTime, firstOpenDay, isTripItem, itemStartDate, tripChoices, tripPicks } from '../utils/trips';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const TZ = 'America/Los_Angeles';
const base = { calendarId: 'local', kind: 'event', notes: '', location: '', buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [], syncState: 'localOnly' };
const allDay = (id: string, start: string, end: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({ ...base, id, title: id, timeMode: { kind: 'allDay', startDate: start, endDate: end }, ...extra }) as CalendarItem;
const timed = (id: string, start: string, end: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({ ...base, id, title: id, timeMode: { kind: 'fixedUtc', startUtc: start, endUtc: end }, ...extra }) as CalendarItem;

const japan = [
  allDay('japan', '2026-12-20', '2026-12-23', { kind: 'context', title: 'Japan' }),
  timed('flight', '2026-12-20T18:30:00Z', '2026-12-21T06:20:00Z', { title: 'NH 105', tripId: 'japan', tripRole: 'transit', zones: [TZ, 'Asia/Tokyo'] }),
  allDay('hotel', '2026-12-21', '2026-12-23', { title: 'Hotel Gracery', tripId: 'japan', tripRole: 'lodging' }),
  timed('early', '2026-12-18T20:00:00Z', '2026-12-18T21:00:00Z', { title: 'Rail pass', tripId: 'japan' }),
];

describe('trips', () => {
  it('words a journey by its zones and an early item by its day', async () => {
    const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: japan, readLocale: MONDAY_24H });
    open.push(transport);
    const plan = transport.tripPlan('japan', TZ);
    expect(describeEntryTime(plan.days[0].entries[0])).toBe('10:30 PST → 15:20 JST (+1)');
    expect(plan.days[1].stays?.[0].displayTitle).toBe('Check in · Hotel Gracery');
    expect(describeOutsideTime(plan.outside![0])).toBe('Fri 18 Dec, 12:00–13:00');
    expect(firstOpenDay(plan.days)).toBe('2026-12-21');
  });

  it('offers what can be put on a trip, nearest first, never what cannot', () => {
    const items = [
      ...japan,
      allDay('ski', '2026-12-22', '2026-12-28', { kind: 'context', title: 'Ski' }),
      timed('museum', '2026-12-22T20:00:00Z', '2026-12-22T22:00:00Z', { title: 'Museum' }),
      timed('far', '2027-03-01T20:00:00Z', '2027-03-01T22:00:00Z', { title: 'Far away' }),
      timed('near', '2026-12-26T20:00:00Z', '2026-12-26T22:00:00Z', { title: 'Near', location: 'Tokyo' }),
      allDay('shared', '2026-12-22', '2026-12-22', { title: 'Shared', calendarId: 'team' }),
      { ...base, id: 'loose', title: 'Loose', kind: 'task', timeMode: { kind: 'unscheduled' } } as CalendarItem,
    ];
    const layers = [{ id: 'team', subscription: {}, sharing: { myRole: 'viewer' } }] as unknown as Layer[];
    const trip = { id: 'japan', startDate: '2026-12-20', endDate: '2026-12-23' };
    const ids = (query = '') => tripPicks(items, layers, trip, TZ, query).map((i) => i.id);
    expect(ids()).toEqual(['museum', 'near', 'far', 'loose']);
    expect(ids('tokyo')).toEqual(['near']);
    expect(itemStartDate(items[1], TZ)).toBe('2026-12-20');
    expect(isTripItem(items[0])).toBe(true);
  });

  it('lists trips that are not over, and the one the item is on', () => {
    const items = [allDay('old', '2026-11-01', '2026-11-05', { kind: 'context' }), allDay('next', '2026-12-20', '2026-12-23', { kind: 'context' })];
    const visit = timed('v', '2026-11-02T20:00:00Z', '2026-11-02T21:00:00Z');
    expect(tripChoices(items, visit, '2026-12-08').map((t) => t.id)).toEqual(['next']);
    expect(tripChoices(items, { ...visit, tripId: 'old' }, '2026-12-08').map((t) => t.id)).toEqual(['old', 'next']);
  });
});
