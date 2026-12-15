import { describe, expect, it } from 'vitest';
import type { CalendarItem } from '../bridge';
import { copiesLine, copiesSpoken } from '../utils/copies';

const copy = (name: string) => ({ itemId: name, calendarId: name.toLowerCase(), calendarName: name, colorHex: '#7C9EF8' });
const item = (copies?: CalendarItem['copies']): CalendarItem =>
  ({
    id: 'a', calendarId: 'local', kind: 'event', title: 'Review', notes: '', location: '',
    timeMode: { kind: 'fixedUtc', startUtc: '2026-12-08T10:00:00Z', endUtc: '2026-12-08T11:00:00Z' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', copies,
  }) as CalendarItem;

describe('copies shown once', () => {
  it('names every other calendar in the spoken label and the details, and nothing without copies', () => {
    const shown = item([copy('Work'), copy('Family'), copy('Club'), copy('Gym')]);
    expect(copiesSpoken(shown)).toBe(', also in Work, Family, Club, Gym');
    expect(copiesLine(shown)).toBe('Also in Work, Family, Club, Gym');
    expect(copiesSpoken(item())).toBe('');
    expect(copiesLine(item([]))).toBe('');
  });
});
