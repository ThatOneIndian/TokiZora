import { describe, expect, it } from 'vitest';
import { barShare, insightsRange, insightsTitle } from '../utils/insights';

describe('insights ranges', () => {
  it('finds the week and month, and steps back from them', () => {
    expect(insightsRange('week', '2026-12-08', 'monday', 0)).toEqual({ startDate: '2026-12-07', endDate: '2026-12-13' });
    expect(insightsRange('week', '2026-12-08', 'sunday', 1)).toEqual({ startDate: '2026-11-29', endDate: '2026-12-05' });
    expect(insightsRange('month', '2026-12-08', 'monday', 0)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(insightsRange('month', '2026-03-31', 'monday', 1)).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(insightsRange('month', '2026-01-15', 'monday', 2)).toEqual({ startDate: '2025-11-01', endDate: '2025-11-30' });
  });

  it('writes a title for each shape of range', () => {
    expect(insightsTitle('week', { startDate: '2026-12-14', endDate: '2026-12-20' })).toBe('14 to 20 December 2026');
    expect(insightsTitle('week', { startDate: '2026-11-30', endDate: '2026-12-06' })).toBe('30 November to 6 December 2026');
    expect(insightsTitle('week', { startDate: '2026-12-28', endDate: '2027-01-03' })).toBe('28 December 2026 to 3 January 2027');
    expect(insightsTitle('month', { startDate: '2026-12-01', endDate: '2026-12-31' })).toBe('December 2026');
  });

  it('scales bars to the longest day and keeps a short day visible', () => {
    expect(barShare(0, 120)).toBe(0);
    expect(barShare(60, 120)).toBe(0.5);
    expect(barShare(1, 600)).toBe(0.04);
  });
});
