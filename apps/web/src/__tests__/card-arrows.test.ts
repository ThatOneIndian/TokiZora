import { describe, expect, it } from 'vitest';
import { cardToward, type CardDay } from '../utils/cardArrows';

const day = (date: string, ...cards: Array<[string, number]>): CardDay<string> => ({
  date,
  cards: cards.map(([card, top]) => ({ card, top })),
});

describe('arrow keys between event cards', () => {
  const week = [
    day('2026-12-07', ['mon-9', 90], ['mon-17', 170]),
    day('2026-12-08'),
    day('2026-12-09', ['wed-8', 80], ['wed-12', 120], ['wed-18', 180]),
  ];

  it('goes through a day and stops at its ends', () => {
    expect(cardToward(week, 'wed-8', 'ArrowDown', '')).toBe('wed-12');
    expect(cardToward(week, 'wed-12', 'ArrowUp', '')).toBe('wed-8');
    expect(cardToward(week, 'wed-18', 'ArrowDown', '')).toBeNull();
    expect(cardToward(week, 'mon-9', 'ArrowUp', '')).toBeNull();
  });

  it('goes sideways over empty days to about the same time', () => {
    expect(cardToward(week, 'mon-17', 'ArrowRight', '')).toBe('wed-18');
    expect(cardToward(week, 'wed-8', 'ArrowLeft', '')).toBe('mon-9');
    expect(cardToward(week, 'wed-8', 'ArrowRight', '')).toBeNull();
  });

  it('steps in from nowhere: right from today on, left before it', () => {
    expect(cardToward(week, null, 'ArrowRight', '2026-12-08')).toBe('wed-8');
    expect(cardToward(week, null, 'ArrowLeft', '2026-12-08')).toBe('mon-17');
    expect(cardToward(week, null, 'ArrowDown', '2026-12-08')).toBeNull();
    expect(cardToward([], null, 'ArrowRight', '2026-12-08')).toBeNull();
  });

  it('goes on to the same weekday of another week in a month', () => {
    const month = [day('2026-12-01', ['a', 0], ['b', 20]), day('2026-12-08'), day('2026-12-15', ['c', 0], ['d', 20])];
    expect(cardToward(month, 'b', 'ArrowDown', '')).toBe('c');
    expect(cardToward(month, 'c', 'ArrowUp', '')).toBe('b');
  });
});
