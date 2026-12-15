import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem, type ProjectedRange } from '../bridge';
import { itemOfCard } from '../utils/copyPaste';
import { dayMonth } from '../utils/doneNote';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const museum = {
  id: 'museum', calendarId: 'local', kind: 'event', title: 'Museum', notes: '', location: '',
  timeMode: { kind: 'fixedUtc', startUtc: '2026-12-08T10:00:00Z', endUtc: '2026-12-08T12:00:00Z' },
  buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
  syncState: 'localOnly',
} as CalendarItem;

describe('duplicate to another day', () => {
  it('names the day as "1 Jul"', () => {
    expect(dayMonth('2026-07-01')).toBe('1 Jul');
  });

  it('asks the core for a copy on the day, at its own time or at the slot', async () => {
    const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: [museum], readLocale: MONDAY_24H });
    open.push(transport);
    const ask = (startMin: number | null) =>
      transport.ask({ method: 'duplicateTo', item: museum, newId: 'copy', date: '2026-12-10', startMin, viewTz: 'UTC' }, Date.now()) as CalendarItem;
    const own = ask(null);
    expect(own.id).toBe('copy');
    expect(own.timeMode).toMatchObject({ startUtc: '2026-12-10T10:00:00Z', endUtc: '2026-12-10T12:00:00Z' });
    expect(ask(15 * 60).timeMode).toMatchObject({ startUtc: '2026-12-10T15:00:00Z', endUtc: '2026-12-10T17:00:00Z' });
  });

  it('finds the item a card stands for, by occurrence or item id, never a busy block', () => {
    const range = {
      days: [{
        timedItems: [
          { item: museum, occurrenceId: 'museum@1', busyOnly: false },
          { item: { ...museum, id: 'x' }, occurrenceId: 'x', busyOnly: true },
        ],
        allDayItems: [],
      }],
    } as unknown as ProjectedRange;
    expect(itemOfCard(range, 'museum@1')?.id).toBe('museum');
    expect(itemOfCard(range, 'museum')?.id).toBe('museum');
    expect(itemOfCard(range, 'x')).toBeNull();
    expect(itemOfCard(null, 'museum')).toBeNull();
  });
});
