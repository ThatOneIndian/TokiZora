import { describe, expect, it } from 'vitest';
import type { CalendarItem } from '../bridge';
import { allDayLimit, dayPhrase, splitAllDay } from '../utils/allDayDrawer';

const item = (id: string, syncState: CalendarItem['syncState'] = 'clean'): CalendarItem =>
  ({ id, title: id, syncState }) as CalendarItem;
const many = (n: number): CalendarItem[] => Array.from({ length: n }, (_, i) => item(`i${i + 1}`));
const ids = (items: CalendarItem[]): string[] => items.map((i) => i.id);

describe('all-day drawer', () => {
  it('shows three on a wide screen and two under 600 px', () => {
    expect([allDayLimit(1280), allDayLimit(600), allDayLimit(599), allDayLimit(375)]).toEqual([3, 3, 2, 2]);
  });

  it('shows everything that fits and counts the rest, in the core order', () => {
    expect(splitAllDay(many(3), 3)).toEqual({ shown: many(3), hidden: 0 });
    const five = splitAllDay(many(5), 3);
    expect([ids(five.shown), five.hidden]).toEqual([['i1', 'i2', 'i3'], 2]);
  });

  it('never says "+1 more": the one item is shown instead', () => {
    expect(splitAllDay(many(4), 3)).toEqual({ shown: many(4), hidden: 0 });
    expect(splitAllDay(many(3), 2)).toEqual({ shown: many(3), hidden: 0 });
  });

  it('never hides an item with a conflict', () => {
    const items = [...many(5), item('late', 'conflict'), item('last')];
    const split = splitAllDay(items, 3);
    expect(ids(split.shown)).toEqual(['i1', 'i2', 'i3', 'late']);
    expect(split.hidden).toBe(3);
  });

  it('shows the one item left over after a conflict kept three in view', () => {
    const items = [...many(3), item('hot', 'conflict'), item('last')];
    expect(splitAllDay(items, 3)).toEqual({ shown: items, hidden: 0 });
  });

  it('says the day in words', () => {
    expect(dayPhrase('2026-12-08')).toBe('Tuesday 8 December');
    expect(dayPhrase('2027-01-01')).toBe('Friday 1 January');
  });
});
