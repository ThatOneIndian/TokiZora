import { describe, expect, it } from 'vitest';
import type { BackupSummary } from '../bridge';
import { describeBackup, formatStamp, restoreQuestionText } from '../utils/backupText';
import {
  EMPTY_REMINDER,
  REMINDER_AFTER_MS,
  parseReminder,
  shouldRemind,
  type ReminderContext,
  type ReminderState,
} from '../utils/backupReminder';

const base: BackupSummary = {
  createdMs: Date.UTC(2026, 11, 13, 9, 30), // 18:30 in Tokyo
  eventCount: 24,
  taskCount: 5,
  calendarCount: 3,
  firstDate: '2026-01-01',
  lastDate: '2027-04-04',
};

describe('what a backup holds, in words', () => {
  it('matches the wording the contract gives', () => {
    expect(restoreQuestionText(base, 'Asia/Tokyo')).toBe(
      'Made 13 Dec 2026 · 24 events, 5 tasks, 3 calendars · 1 Jan 2026 to 4 Apr 2027. What you have now is kept first.',
    );
  });

  it('writes singulars and leaves out what is missing', () => {
    expect(describeBackup({ ...base, eventCount: 1, taskCount: 0, calendarCount: 1 }, 'UTC')).toBe(
      'Made 13 Dec 2026 · 1 event, 1 calendar · 1 Jan 2026 to 4 Apr 2027.',
    );
    expect(describeBackup({ ...base, eventCount: 0, taskCount: 1, calendarCount: 0 }, 'UTC')).toContain('· 1 task ·');
    expect(describeBackup({ ...base, createdMs: null, firstDate: null, lastDate: null }, 'UTC')).toBe(
      '24 events, 5 tasks, 3 calendars.',
    );
  });

  it('writes one day once and says so for an empty calendar', () => {
    expect(describeBackup({ ...base, firstDate: '2026-12-13', lastDate: '2026-12-13' }, 'UTC')).toBe(
      'Made 13 Dec 2026 · 24 events, 5 tasks, 3 calendars · 13 Dec 2026.',
    );
    const empty = { createdMs: base.createdMs, eventCount: 0, taskCount: 0, calendarCount: 0, firstDate: null, lastDate: null };
    expect(describeBackup(empty, 'UTC')).toBe('Made 13 Dec 2026 · An empty calendar.');
  });

  it('dates follow the view zone, and times are 24-hour with two digits', () => {
    expect(describeBackup({ ...base, createdMs: Date.UTC(2026, 11, 13, 20, 0) }, 'Asia/Tokyo')).toContain('Made 14 Dec 2026');
    expect(formatStamp(base.createdMs!, 'Asia/Tokyo')).toBe('13 Dec 2026, 18:30');
    expect(formatStamp(Date.UTC(2026, 0, 4, 5, 7), 'UTC')).toBe('4 Jan 2026, 05:07');
  });
});

describe('the web backup reminder rule', () => {
  const NOW = Date.UTC(2026, 11, 13);
  const DAY = 86_400_000;
  const ctx: ReminderContext = { nowMs: NOW, itemCount: 12, busy: false, desktop: false };
  const state = (patch: Partial<ReminderState>): ReminderState => ({ ...EMPTY_REMINDER, ...patch });

  it('waits 30 days after first use when there never was a backup', () => {
    expect(shouldRemind(state({ firstUseMs: NOW - 29 * DAY }), ctx)).toBe(false);
    expect(shouldRemind(state({ firstUseMs: NOW - 30 * DAY }), ctx)).toBe(true);
    expect(shouldRemind(EMPTY_REMINDER, ctx)).toBe(false);
  });

  it('counts from the last backup once there was one', () => {
    expect(shouldRemind(state({ firstUseMs: NOW - 90 * DAY, lastBackupMs: NOW - 30 * DAY }), ctx)).toBe(false);
    expect(shouldRemind(state({ firstUseMs: NOW - 90 * DAY, lastBackupMs: NOW - 31 * DAY }), ctx)).toBe(true);
    expect(shouldRemind(state({ firstUseMs: NOW - 90 * DAY, lastBackupMs: NOW - DAY }), ctx)).toBe(false);
  });

  it('stays quiet for 30 days after Not now, then asks again', () => {
    const old = state({ firstUseMs: NOW - 90 * DAY, quietUntilMs: NOW + 1 });
    expect(shouldRemind(old, ctx)).toBe(false);
    expect(shouldRemind(old, { ...ctx, nowMs: NOW + REMINDER_AFTER_MS })).toBe(true);
  });

  it('never shows on an empty calendar, behind a sheet, or in the Mac app', () => {
    const due = state({ firstUseMs: NOW - 90 * DAY });
    expect(shouldRemind(due, ctx)).toBe(true);
    expect(shouldRemind(due, { ...ctx, itemCount: 0 })).toBe(false);
    expect(shouldRemind(due, { ...ctx, busy: true })).toBe(false);
    expect(shouldRemind(due, { ...ctx, desktop: true })).toBe(false);
  });

  it('reads saved state and shrugs off damage', () => {
    expect(parseReminder('{"firstUseMs":5,"lastBackupMs":null,"quietUntilMs":"x"}')).toEqual(state({ firstUseMs: 5 }));
    for (const raw of [null, '', '{', '[]', '7']) {
      expect(parseReminder(raw)).toEqual(EMPTY_REMINDER);
    }
  });
});
