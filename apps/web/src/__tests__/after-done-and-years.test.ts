import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, toAsyncTransport, type CalendarItem } from '../bridge';
import { withoutShownParts } from '../bridge/CoreBridgeTransport';
import { doneNote, followOnOf, nextWhen } from '../utils/doneNote';
import { afterDoneDays, chooseRepeat, chooseRepeatAfterDone, countedYear } from '../utils/seriesEdit';
import { shownTitle } from '../utils/shownTitle';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const item = (id: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({
    id, calendarId: 'local', kind: 'task', title: id, notes: '', location: '', timeMode: { kind: 'unscheduled' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', ...extra,
  }) as CalendarItem;

async function start(items: CalendarItem[]) {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: items, readLocale: MONDAY_24H });
  open.push(transport);
  return transport;
}

describe('days after it is done', () => {
  it('chooses repeats so that days after done and rrule never meet, and the counted year goes with yearly', () => {
    const task = item('t', { rrule: 'FREQ=WEEKLY' });
    const after = chooseRepeatAfterDone(task, undefined);
    expect(after).toMatchObject({ rrule: null, repeatAfterDays: 14 });
    expect(chooseRepeatAfterDone({ ...after, repeatAfterDays: 30 }, 30).repeatAfterDays).toBe(30);
    expect(chooseRepeat(after, 'FREQ=DAILY')).toMatchObject({ rrule: 'FREQ=DAILY', repeatAfterDays: undefined });
    const yearly = chooseRepeat({ ...task, startYear: 1990 }, 'FREQ=YEARLY');
    expect(yearly.startYear).toBe(1990);
    expect(chooseRepeat(yearly, 'FREQ=MONTHLY').startYear).toBeUndefined();
    expect(chooseRepeat(yearly, null).startYear).toBeUndefined();
  });

  it('holds what is typed to what the core accepts', () => {
    expect(afterDoneDays('14')).toBe(14);
    expect(afterDoneDays('99999')).toBe(3650);
    expect(afterDoneDays('0')).toBeNull();
    expect(afterDoneDays('')).toBeNull();
    expect(countedYear('1990', 2026)).toBe(1990);
    expect(countedYear('2027', 2026)).toBeUndefined();
    expect(countedYear('199', 2026)).toBeUndefined();
    expect(countedYear('', 2026)).toBeUndefined();
  });

  it('finds the item that followed, and says when it comes', () => {
    expect(followOnOf(['water', 'water~2'])).toEqual({ id: 'water~2', prevId: 'water' });
    expect(followOnOf(['water~2', 'water~3'])).toEqual({ id: 'water~3', prevId: 'water~2' });
    expect(followOnOf(['water~2'])).toBeNull();
    expect(followOnOf(['water'])).toBeNull();
    const at = (timeMode: CalendarItem['timeMode'], extra: Partial<CalendarItem> = {}) => item('n', { timeMode, ...extra });
    expect(nextWhen(at({ kind: 'fixedUtc', startUtc: '2026-12-27T23:30:00Z', endUtc: '2026-12-28T00:00:00Z' }), 'Asia/Tokyo', 'monday')).toBe('28 Dec');
    expect(nextWhen(at({ kind: 'allDay', startDate: '2026-12-27', endDate: '2026-12-27' }), 'UTC', 'monday')).toBe('27 Dec');
    expect(nextWhen(at({ kind: 'unscheduled' }, { bucket: { span: 'week', from: '2027-01-14' } }), 'UTC', 'monday')).toBe('week of 11 Jan');
    expect(nextWhen(at({ kind: 'unscheduled' }, { bucket: { span: 'month', from: '2027-01-14' } }), 'UTC', 'monday')).toBe('January');
    expect(nextWhen(at({ kind: 'unscheduled' }), 'UTC', 'monday')).toBeNull();
  });

  it('writes the note from what the engine really made when it was ticked off', async () => {
    const transport = await start([
      item('water', { title: 'Water plants', repeatAfterDays: 19, timeMode: { kind: 'allDay', startDate: '2026-12-01', endDate: '2026-12-01' } }),
    ]);
    const res = transport.applyCommand({ kind: 'updateItem', item: { ...transport.getItem('water')!, isCompleted: true } }, Date.parse('2026-12-08T12:00:00Z'));
    const follow = followOnOf(res.affectedIds)!;
    const next = transport.getItem(follow.id)!;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(doneNote(transport.getItem(follow.prevId)!, next, tz, 'monday')).toMatch(/^Done “Water plants”\. Next: 27 Dec$/);
  });
});

describe('titles as shown', () => {
  it('shows the core\'s counted title when there is one', async () => {
    expect(shownTitle({ title: 'Mina Birthday' })).toBe('Mina Birthday');
    const transport = await start([
      item('b', { kind: 'event', title: 'Mina Birthday', rrule: 'FREQ=YEARLY', startYear: 1990, timeMode: { kind: 'allDay', startDate: '2026-12-09', endDate: '2026-12-09' } }),
    ]);
    const day = transport.projectDay('2026-12-09', 'UTC');
    expect(shownTitle(day.allDayItems[0])).toBe('Mina 36th Birthday');
    expect(day.allDayItems[0].title).toBe('Mina Birthday');
  });

  it('stores an item whose yes or no was switched off again', async () => {
    const transport = await start([]);
    const off = { ...item('s', { title: 'Mina' }), isUrgent: undefined, isFlexible: undefined } as CalendarItem;
    await toAsyncTransport(transport).applyCommand({ kind: 'createItem', item: off });
    expect(transport.getItem('s')?.title).toBe('Mina');
  });

  it('never sends the shown parts back to the engine', async () => {
    expect(withoutShownParts({ a: [{ displayTitle: 'x', copies: [1], title: 't', item: { displayTitle: 'y', id: 1 } }] })).toEqual({
      a: [{ title: 't', item: { id: 1 } }],
    });
    const transport = await start([]);
    const sent: unknown[] = [];
    const real = transport.applyCommand.bind(transport);
    transport.applyCommand = (command, nowMs) => (sent.push(command), real(command, nowMs));
    const lifted = toAsyncTransport(transport);
    const shown = { ...item('s', { title: 'Mina Birthday' }), displayTitle: 'Mina 36th Birthday', copies: [{ calendarId: 'x', calendarName: 'X', colorHex: '#fff' }] } as CalendarItem;
    await lifted.applyCommand({ kind: 'createItem', item: shown });
    expect(JSON.stringify(sent)).not.toMatch(/displayTitle|copies/);
    expect(transport.getItem('s')?.title).toBe('Mina Birthday');
  });
});
