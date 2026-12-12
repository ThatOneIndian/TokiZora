import { describe, expect, it } from 'vitest';
import type { QuietHoursSummary } from '../bridge';
import { dragSpan } from '../utils/dates';
import {
  buildTimeModeFromInspectorFields,
  extractEditableDates,
  timedEndDate,
  timedSpanOf,
  validateInspectorFields,
} from '../utils/inspector';

const quiet = (collapsed: boolean): QuietHoursSummary => ({
  startMin: 0,
  endMin: 360,
  collapsed,
  seamPx: 28,
  gridStartMin: 360,
  totalGridPx: 28 + 18 * 64,
  hiddenItemCount: 0,
  label: '',
});

describe('dragSpan', () => {
  it('covers whole quarter hours in either direction', () => {
    expect(dragSpan(842, 927, quiet(true))).toEqual({ startMin: 840, endMin: 930 });
    expect(dragSpan(927, 842, quiet(true))).toEqual({ startMin: 840, endMin: 930 });
  });

  it('is never shorter than a quarter hour and stays inside the day', () => {
    expect(dragSpan(840, 840, quiet(true))).toEqual({ startMin: 840, endMin: 855 });
    expect(dragSpan(1440, 1440, quiet(true))).toEqual({ startMin: 1425, endMin: 1440 });
    expect(dragSpan(1300, 1440, quiet(true)).endMin).toBe(1440);
  });

  it('stops at folded quiet hours and passes through unfolded ones', () => {
    expect(dragSpan(480, 100, quiet(true))).toEqual({ startMin: 360, endMin: 480 });
    expect(dragSpan(480, 100, quiet(false))).toEqual({ startMin: 90, endMin: 480 });
  });
});

describe('editing events that pass midnight', () => {
  const reopen = (startUtc: string, endUtc: string, edits: Partial<{ dateStr: string; startTimeStr: string; endTimeStr: string }> = {}) => {
    const loaded = extractEditableDates({ kind: 'fixedUtc', startUtc, endUtc }, 'UTC', '2026-12-08');
    const span = timedSpanOf(loaded);
    const next = { ...loaded, ...edits };
    const fields = { ...next, endDateStr: timedEndDate(next.dateStr, span, next.startTimeStr, next.endTimeStr) };
    return {
      hint: validateInspectorFields(fields),
      time: buildTimeModeFromInspectorFields({ ...fields, viewTz: 'UTC', fallbackDate: '2026-12-08' }),
    };
  };

  it('keeps the length of an overnight event and of one ending at midnight', () => {
    for (const end of ['2026-12-09T01:30:00Z', '2026-12-09T00:00:00Z', '2026-12-10T23:30:00Z']) {
      const { hint, time } = reopen('2026-12-08T23:00:00Z', end);
      expect(hint).toBeNull();
      expect(time).toEqual({ kind: 'fixedUtc', startUtc: '2026-12-08T23:00:00Z', endUtc: end });
    }
  });

  it('moves with a new date, and ends the same day when the end is moved before midnight', () => {
    expect(reopen('2026-12-08T23:00:00Z', '2026-12-09T01:30:00Z', { dateStr: '2026-12-20' }).time).toMatchObject({
      startUtc: '2026-12-20T23:00:00Z',
      endUtc: '2026-12-21T01:30:00Z',
    });
    expect(reopen('2026-12-08T23:00:00Z', '2026-12-09T01:30:00Z', { endTimeStr: '23:45' }).time).toMatchObject({
      endUtc: '2026-12-08T23:45:00Z',
    });
  });
});
