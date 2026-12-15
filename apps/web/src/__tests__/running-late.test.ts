import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem } from '../bridge';
import { lateNote, movesByDefault } from '../utils/runLate';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const at = (id: string, kind: 'event' | 'task', start: string, end: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({
    id, calendarId: 'local', kind, title: id, notes: '', location: '',
    timeMode: { kind: 'fixedUtc', startUtc: start, endUtc: end },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', ...extra,
  }) as CalendarItem;

describe('running late', () => {
  it('splits the summary into a title and a detail', () => {
    expect(lateNote('Moved 2 plans 15 min later. Stopped before Dentist at 15:00.')).toEqual({
      title: 'Moved 2 plans 15 min later',
      detail: 'Stopped before Dentist at 15:00.',
    });
    expect(lateNote('Moved Dr. Sato 15 min later. Stopped before Dr. Ito at 15:00.').title).toBe('Moved Dr. Sato 15 min later');
    expect(lateNote('Moved Run 30 min later.')).toEqual({ title: 'Moved Run 30 min later' });
    expect(lateNote('Nothing left to move today.')).toEqual({ title: 'Nothing left to move today' });
  });

  it('knows what moves by default', () => {
    expect(movesByDefault({ kind: 'task' })).toBe(true);
    expect(movesByDefault({ kind: 'event' })).toBe(false);
  });

  it('moves a task and an event marked as flexible, and stops before a fixed one', async () => {
    const transport = await WasmCoreTransport.create({
      wasmBytes,
      storage: createMemoryStorage(),
      readLocale: MONDAY_24H,
      seedItems: [
        at('task', 'task', '2026-12-08T10:00:00Z', '2026-12-08T10:30:00Z'),
        at('soft', 'event', '2026-12-08T11:00:00Z', '2026-12-08T12:00:00Z', { isFlexible: true }),
        at('wall', 'event', '2026-12-08T12:20:00Z', '2026-12-08T13:00:00Z'),
      ],
    });
    open.push(transport);
    const answer = transport.ask(
      { method: 'runLate', date: '2026-12-08', afterMinute: 9 * 60, deltaMin: 15, viewTz: 'UTC' },
      Date.parse('2026-12-08T09:00:00Z'),
    );
    expect(answer.moved.map((m) => m.itemId)).toEqual(['task', 'soft']);
    expect(answer.stoppedBy?.title).toBe('wall');
    expect(answer.result).toBeDefined();
    expect(lateNote(answer.summary).detail).toMatch(/^Stopped before wall at/);
  });
});
