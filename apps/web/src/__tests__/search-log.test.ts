import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem } from '../bridge';
import { hitSpoken, logSections } from '../utils/searchLog';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const visit = (id: string, date: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({
    id, calendarId: 'local', kind: 'event', title: 'Dentist', notes: '', location: '',
    timeMode: { kind: 'fixedUtc', startUtc: `${date}T09:00:00Z`, endUtc: `${date}T10:00:00Z` },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', ...extra,
  }) as CalendarItem;

describe('search log', () => {
  it('splits what was found into the sections that have hits and words each one', async () => {
    const transport = await WasmCoreTransport.create({
      wasmBytes, storage: createMemoryStorage(), readLocale: MONDAY_24H,
      seedItems: [visit('a', '2026-08-12'), visit('b', '2027-01-04'), visit('c', '2026-11-02', { title: 'Oil change' })],
    });
    open.push(transport);
    const now = Date.parse('2026-12-13T20:00:00Z');
    transport.applyCommand({ kind: 'upsertDayNote', note: { id: 'n', date: '2026-12-12', text: 'Oil change, 82,000 km' } }, now);

    const dentist = transport.ask({ method: 'searchLog', query: 'dentist', viewTz: 'UTC' }, now);
    expect(logSections(dentist).map((s) => [s.title, s.hits.length])).toEqual([['Last time', 1], ['Coming up', 1]]);
    expect(hitSpoken(dentist.last[0])).toMatch(/^Dentist, \d+ months ago, Aug 12$/);

    const oil = logSections(transport.ask({ method: 'searchLog', query: 'oil', viewTz: 'UTC' }, now));
    expect(oil).toHaveLength(1);
    expect(oil[0].hits.map((h) => [h.title, Boolean(h.note)])).toEqual([['Oil change, 82,000 km', true], ['Oil change', false]]);
    expect(logSections(null)).toEqual([]);
  });
});
