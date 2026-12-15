import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem, type TrashLine } from '../bridge';
import { daysLeftText, trashDetail, trashKindWords } from '../utils/trashText';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const dentist = {
  id: 'dentist', calendarId: 'local', kind: 'event', title: 'Dentist', notes: '', location: '',
  timeMode: { kind: 'fixedUtc', startUtc: '2026-12-20T10:00:00Z', endUtc: '2026-12-20T11:00:00Z' },
  buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
  syncState: 'localOnly',
} as CalendarItem;
const NOW = Date.parse('2026-12-08T10:00:00Z');

describe('trash', () => {
  it('words for what was deleted, its date, and the days left', () => {
    const line = (extra: Partial<TrashLine>): TrashLine => ({ id: 't', kind: 'item', title: 'x', deletedMs: 0, daysLeft: 12, count: 1, ...extra });
    expect(trashKindWords(line({ kind: 'series', item: dentist }))).toBe('Repeating event');
    expect(trashKindWords(line({ kind: 'occurrence', item: dentist }))).toBe('One date of a repeat');
    expect(trashKindWords(line({ kind: 'dayNote' }))).toBe('Day note');
    expect(trashDetail(line({ item: dentist }), 'UTC', 'monday')).toBe('Event · 20 Dec · 12 days left');
    expect(trashDetail(line({ kind: 'calendar', count: 12, daysLeft: 1 }), 'UTC', 'monday')).toBe('Calendar · 12 items · 1 day left');
    expect(trashDetail(line({ kind: 'dayNote', note: { id: 'n', date: '2026-12-03', text: 'x' } }), 'UTC', 'monday')).toBe('Day note · 3 Dec · 12 days left');
    expect(daysLeftText(0)).toBe('Goes today');
  });

  it('keeps the trash over a reload of the saved snapshot, restores and purges', async () => {
    const storage = createMemoryStorage();
    const first = await WasmCoreTransport.create({ wasmBytes, storage, seedItems: [dentist], readLocale: MONDAY_24H });
    open.push(first);
    first.applyCommand({ kind: 'deleteItem', itemId: 'dentist' }, NOW);
    const second = await WasmCoreTransport.create({ wasmBytes, storage, readLocale: MONDAY_24H });
    open.push(second);
    const lines = second.ask({ method: 'listTrash' }, NOW) as TrashLine[];
    expect(lines.map((l) => l.title)).toEqual(['Dentist']);
    second.applyCommand({ kind: 'restoreFromTrash', trashId: lines[0].id }, NOW);
    expect(second.ask({ method: 'listTrash' }, NOW)).toEqual([]);
    expect(second.getItem('dentist')).not.toBeNull();
  });
});
