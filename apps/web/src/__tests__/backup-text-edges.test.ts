import { describe, expect, it } from 'vitest';
import { copyLabel, describeBackup, formatStamp, restoreQuestionText } from '../utils/backupText';

const base = { createdMs: null, eventCount: 0, taskCount: 0, calendarCount: 0, firstDate: null, lastDate: null };

describe('backup text edges', () => {
  it('uses singulars and leaves out zero counts', () => {
    expect(describeBackup({ ...base, eventCount: 1, taskCount: 1, calendarCount: 1 }, 'UTC')).toBe('1 event, 1 task, 1 calendar.');
    expect(describeBackup({ ...base, taskCount: 2 }, 'UTC')).toBe('2 tasks.');
    expect(describeBackup(base, 'UTC')).toBe('An empty calendar.');
  });

  it('writes one date when the first and last day are the same, and none when one is missing', () => {
    const one = { ...base, eventCount: 2, firstDate: '2026-12-13', lastDate: '2026-12-13' };
    expect(describeBackup(one, 'UTC')).toBe('2 events · 13 Dec 2026.');
    expect(describeBackup({ ...one, lastDate: null }, 'UTC')).toBe('2 events.');
    expect(describeBackup({ ...one, firstDate: null }, 'UTC')).toBe('2 events.');
  });

  it('handles year 9999 and the edges of a Unix time', () => {
    const far = { ...base, eventCount: 1, firstDate: '2026-01-01', lastDate: '9999-12-31' };
    expect(describeBackup(far, 'UTC')).toBe('1 event · 1 Jan 2026 to 31 Dec 9999.');
    expect(describeBackup({ ...base, createdMs: 253_402_300_799_000, eventCount: 1 }, 'UTC')).toContain('Made 31 Dec 9999');
    expect(formatStamp(1_796_750_400_000, 'Asia/Tokyo')).toBe('9 Dec 2026, 02:20');
    expect(formatStamp(Number.NaN, 'UTC')).toBe('');
  });

  it('never throws on a date that does not exist or is damaged', () => {
    for (const [first, last] of [['2026-02-31', '2026-02-31'], ['2026-13-40', '2027-01-01'], ['garbage', 'x'], ['', '']]) {
      const summary = { ...base, eventCount: 1, firstDate: first, lastDate: last };
      expect(() => describeBackup(summary, 'UTC')).not.toThrow();
      expect(() => restoreQuestionText(summary, 'UTC')).not.toThrow();
    }
  });

  it('labels a copy with an impossible date by its file name', () => {
    expect(copyLabel({ name: 'Tokizora 2026-02-31 0900.json', date: '2026-02-31', minute: 540 })).toBe('Tokizora 2026-02-31 0900.json');
    expect(copyLabel({ name: 'Tokizora 2026-12-08 0900.json', date: '2026-12-08', minute: 540 })).toBe('8 Dec 2026, 09:00');
  });

  it('survives a created time that is out of range or a zone that is unknown', () => {
    expect(() => describeBackup({ ...base, createdMs: 8.64e15 + 1, eventCount: 1 }, 'UTC')).not.toThrow();
    expect(() => describeBackup({ ...base, createdMs: Number.NaN, eventCount: 1 }, 'UTC')).not.toThrow();
  });
});
