import { afterEach, describe, expect, it } from 'vitest';
import { SNAPSHOT_STORAGE_KEY, WasmCoreTransport, createMemoryStorage, type CalendarItem } from '../bridge';
import { browserTimeZone } from '../utils/deviceLocale';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const task = (id: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({
    id, calendarId: 'local', kind: 'task', title: id, notes: '', location: '', timeMode: { kind: 'unscheduled' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', ...extra,
  }) as CalendarItem;

async function start(items: CalendarItem[]) {
  const storage = createMemoryStorage();
  const transport = await WasmCoreTransport.create({ wasmBytes, storage, seedItems: items, readLocale: MONDAY_24H });
  open.push(transport);
  return { transport, saved: () => JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!) };
}

describe('ask', () => {
  it('answers requests without a method of their own', async () => {
    const { transport } = await start([]);
    const slots = [{ startUtc: '2026-12-09T15:00:00Z', endUtc: '2026-12-09T16:00:00Z' }];
    expect(transport.ask({ method: 'formatSlots', slots, viewTz: 'UTC', otherTz: 'Asia/Tokyo' })).toBe(
      'Wed 9 Dec · 15:00–16:00 UTC (Thu 00:00–01:00 JST)',
    );
  });

  it('saves after a request that changes the calendar', async () => {
    const { transport, saved } = await start([task('old')]);
    transport.applyCommand({ kind: 'deleteItem', itemId: 'old' });
    expect(saved().trash).toHaveLength(1);
    transport.ask({ method: 'purgeTrash', all: true });
    expect(saved().trash ?? []).toHaveLength(0);
  });

  it('tells the engine where the device is, so a finished task comes back from its own today', async () => {
    expect(browserTimeZone()).toBeTruthy();
    const { transport } = await start([task('filter', { repeatAfterDays: 10, timeMode: { kind: 'allDay', startDate: '2026-12-01', endDate: '2026-12-01' } })]);
    // 20:00 UTC is the next day in Tokyo: the engine must count from where this machine is.
    const now = Date.parse('2026-12-08T20:00:00Z');
    transport.applyCommand({ kind: 'updateItem', item: { ...transport.getItem('filter')!, isCompleted: true } }, now);
    const here = new Intl.DateTimeFormat('en-CA', { timeZone: browserTimeZone() }).format(now + 10 * 86_400_000);
    const dates = transport.listItems().map((i) => (i.timeMode.kind === 'allDay' ? i.timeMode.startDate : ''));
    expect(dates).toContain(here);
  });
});
