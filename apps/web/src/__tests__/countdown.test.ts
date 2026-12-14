import { describe, expect, it } from 'vitest';
import { countdownWords, countsDownByDefault, repeatsDaily, tripWait } from '../utils/countdown';

describe('countdown words', () => {
  it('builds the phrase from the number of days', () => {
    expect(countdownWords(0)).toBe('today');
    expect(countdownWords(1)).toBe('tomorrow');
    expect(countdownWords(12)).toBe('in 12 days');
  });

  it('counts trips down by default and nothing else', () => {
    expect(countsDownByDefault({ kind: 'context' })).toBe(true);
    expect(countsDownByDefault({ kind: 'event' })).toBe(false);
  });

  it('knows daily repeats', () => {
    expect(repeatsDaily('FREQ=DAILY;COUNT=3')).toBe(true);
    expect(repeatsDaily('FREQ=WEEKLY')).toBe(false);
    expect(repeatsDaily(null)).toBe(false);
  });
});

describe('trip head', () => {
  it('says how long to wait, and nothing for a trip that opted out or has begun', () => {
    expect(tripWait(12, true)).toBe('in 12 days');
    expect(tripWait(1, true)).toBe('Tomorrow');
    expect(tripWait(12, false)).toBeNull();
    expect(tripWait(0, true)).toBeNull();
    expect(tripWait(-5, true)).toBeNull();
  });
});
