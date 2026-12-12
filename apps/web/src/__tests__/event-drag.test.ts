import { describe, expect, it } from 'vitest';
import type { CalendarItem, ProjectedTimedItem, QuietHoursSummary } from '../bridge';
import { canResize, dragLabel, dragMove, dragResize, isUnchanged } from '../utils/eventDrag';
import { scopesForEdit } from '../utils/seriesEdit';

const open = { collapsed: false, startMin: 0, endMin: 360 } as QuietHoursSummary;
const folded = { ...open, collapsed: true };

function card(startMin: number, endMin: number, startUtc = '2026-12-08T09:10:00Z', endUtc = '2026-12-08T10:10:00Z') {
  return {
    date: '2026-12-08',
    startMin,
    endMin,
    item: { timeMode: { kind: 'fixedUtc', startUtc, endUtc } },
  } as ProjectedTimedItem;
}

describe('dragging an event', () => {
  it('snaps to quarter hours and reports the change', () => {
    const drop = dragMove(card(550, 610), 613, '2026-12-10', folded);
    expect([drop.startMin, drop.endMin]).toEqual([615, 675]);
    expect(drop.by).toEqual({ days: 2, minutes: 65, lengthDeltaMin: 0 });
    expect(dragLabel(drop)).toBe('10:15–11:15');
  });

  it('keeps an odd start time when only the day changes', () => {
    expect(dragMove(card(550, 610), 553, '2026-12-09', folded).by).toEqual({ days: 1, minutes: 0, lengthDeltaMin: 0 });
    expect(isUnchanged(dragMove(card(550, 610), 553, '2026-12-08', folded))).toBe(true);
  });

  it('stops at folded quiet hours and at the ends of the day', () => {
    expect(dragMove(card(540, 600), 100, '2026-12-08', folded).startMin).toBe(360);
    expect(dragMove(card(540, 600), 100, '2026-12-08', open).startMin).toBe(105);
    const late = dragMove(card(1320, 1380), 1500, '2026-12-08', open);
    expect(late.startMin).toBe(1425);
    expect(dragLabel(late)).toBe('23:45–00:45');
  });

  it('resizes to at least a quarter of an hour and at most midnight', () => {
    expect(dragResize(card(540, 600), 652, open).by.lengthDeltaMin).toBe(45);
    expect(dragResize(card(540, 600), 300, open).endMin).toBe(555);
    expect(dragResize(card(540, 600), 2000, open).endMin).toBe(1440);
  });

  it('cannot resize a card cut off at midnight', () => {
    expect(canResize(card(540, 600))).toBe(true);
    expect(canResize(card(1380, 1440, '2026-12-08T23:00:00Z', '2026-12-09T01:00:00Z'))).toBe(false);
    expect(canResize(card(1380, 1440, '2026-12-08T23:00:00Z', '2026-12-09T00:00:00Z'))).toBe(true);
  });
});

describe('which occurrences an edit can be for', () => {
  const base = { title: 'Standup', rrule: 'FREQ=WEEKLY', isCompleted: false, timeMode: { kind: 'allDay' } } as CalendarItem;
  it('asks only what makes sense', () => {
    expect(scopesForEdit(base, { ...base })).toEqual([]);
    expect(scopesForEdit(base, { ...base, isCompleted: true })).toEqual(['one']);
    expect(scopesForEdit(base, { ...base, title: 'Sync' })).toEqual(['one', 'following', 'all']);
    expect(scopesForEdit(base, { ...base, rrule: 'FREQ=DAILY' })).toEqual(['following', 'all']);
    expect(scopesForEdit(base, { ...base, rrule: null })).toEqual(['following']);
  });
});
