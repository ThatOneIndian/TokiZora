import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem } from '../bridge';
import { DEFAULT_PREFERENCES, sanitizePreferences } from '../bridge/preferences';
import { buildYearMonths, stepInMonth, weekdayLetters, yearColumns } from '../utils/yearGrid';
import { MONDAY_24H, SUNDAY_12H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const base = { calendarId: 'local', notes: '', location: '', buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [], syncState: 'localOnly' };
const allDay = (id: string, start: string, end: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({ ...base, id, kind: 'event', title: id, timeMode: { kind: 'allDay', startDate: start, endDate: end }, ...extra }) as CalendarItem;

async function plan(items: CalendarItem[], readLocale = MONDAY_24H) {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: items, readLocale });
  open.push(transport);
  return transport.ask({ method: 'projectYear', year: 2026, viewTz: 'UTC' });
}

describe('year grid', () => {
  it('keeps the year view in saved preferences and still reads the old 4-week one as month', () => {
    expect(sanitizePreferences({ viewMode: 'year' }, DEFAULT_PREFERENCES).viewMode).toBe('year');
    expect(sanitizePreferences({ viewMode: 'rolling4w' }, DEFAULT_PREFERENCES).viewMode).toBe('month');
    expect(sanitizePreferences({ viewMode: 'decade' }, DEFAULT_PREFERENCES).viewMode).toBe(DEFAULT_PREFERENCES.viewMode);
  });

  it('lays a month out in whole weeks that start where the week starts', async () => {
    const year = await plan([]);
    const monday = buildYearMonths(year, 'monday')[11]; // December 2026 starts on a Tuesday
    expect(monday.weeks).toHaveLength(5);
    expect(monday.weeks[0].days.map((d) => d?.dayNumber ?? null)).toEqual([null, 1, 2, 3, 4, 5, 6]);
    const sunday = buildYearMonths(year, 'sunday')[11];
    expect(sunday.weeks[0].days.map((d) => d?.dayNumber ?? null)).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(weekdayLetters('saturday')).toEqual(['S', 'S', 'M', 'T', 'W', 'T', 'F']);
    expect(buildYearMonths(year, 'monday').reduce((n, m) => n + m.weeks.flatMap((w) => w.days).filter(Boolean).length, 0)).toBe(365);
  });

  it('keeps two lanes a week, trips first, and counts what did not fit', async () => {
    const year = await plan([
      allDay('japan', '2026-12-08', '2026-12-10', { kind: 'context', title: 'Japan' }),
      allDay('a', '2026-12-08', '2026-12-09', { title: 'A' }),
      allDay('b', '2026-12-08', '2026-12-09', { title: 'B' }),
      allDay('c', '2026-12-09', '2026-12-10', { title: 'C' }),
      allDay('later', '2026-12-30', '2027-01-03', { kind: 'context', title: 'Ski' }),
    ]);
    const december = buildYearMonths(year, 'monday')[11];
    const week = december.weeks[1]; // 7 to 13 December
    expect(week.bars.filter((b) => b.lane === 0).map((b) => [b.title, b.col, b.span])[0]).toEqual(['Japan', 1, 3]);
    expect(week.bars).toHaveLength(2);
    expect(week.extra).toBe(2);
    const last = december.weeks[4].bars[0];
    expect([last.title, last.span]).toEqual(['Ski', 2]); // 30 and 31 December, cut at the month's end
    expect(buildYearMonths(year, 'monday')[0].weeks.flatMap((w) => w.bars)).toEqual([]);
  });

  it('lists at most four marks under a month and counts the rest', async () => {
    const marks = ['02', '05', '09', '12', '20'].map((d) => allDay(`m${d}`, `2026-03-${d}`, `2026-03-${d}`, { title: `Mark ${d}`, countdown: true }));
    const year = await plan(marks);
    const march = buildYearMonths(year, 'monday')[2];
    expect(march.marks.length + march.moreMarks).toBe(year.marks.filter((m) => m.date.startsWith('2026-03')).length);
    expect(march.marks.length).toBeLessThanOrEqual(4);
  });

  it('moves between days of a month with the arrow keys and stays inside it', () => {
    expect(stepInMonth('2026-12-08', 'ArrowRight', '2026-12')).toBe('2026-12-09');
    expect(stepInMonth('2026-12-08', 'ArrowDown', '2026-12')).toBe('2026-12-15');
    expect(stepInMonth('2026-12-31', 'ArrowRight', '2026-12')).toBeNull();
    expect(stepInMonth('2026-12-08', 'End', '2026-12')).toBe('2026-12-31');
    expect(stepInMonth('2026-12-08', 'a', '2026-12')).toBeNull();
    expect([1300, 800, 375].map(yearColumns)).toEqual([4, 3, 2]);
    expect(SUNDAY_12H().weekStart).toBe('sunday');
  });
});
