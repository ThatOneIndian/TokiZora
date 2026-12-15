import { describe, expect, it } from 'vitest';
import type { CalendarItem } from '../bridge';
import { ASAZORA_TOKENS, YOZORA_TOKENS } from '../theme/tokens';
import { isShownTentative, softFill, tentativeSpoken, tentativeSurface } from '../utils/tentative';

const timed = { kind: 'fixedUtc', startUtc: '2026-12-09T10:00:00Z', endUtc: '2026-12-09T11:00:00Z' } as CalendarItem['timeMode'];

function rgba(c: string): [number, number, number, number] {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (m) {
    const [r, g, b, a = 1] = m[1].split(',').map(Number);
    return [r, g, b, a];
  }
  const n = parseInt(c.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255, 1];
}
const over = (top: string, under: string): [number, number, number] => {
  const [r, g, b, a] = rgba(top);
  const u = rgba(under);
  return [r * a + u[0] * (1 - a), g * a + u[1] * (1 - a), b * a + u[2] * (1 - a)];
};
const lum = ([r, g, b]: number[]): number => {
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: number[], b: number[]): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('tentative', () => {
  it('shows only for items with a day', () => {
    expect(isShownTentative({ isTentative: true, timeMode: timed })).toBe(true);
    expect(isShownTentative({ isTentative: true, timeMode: { kind: 'unscheduled' } })).toBe(false);
    expect(isShownTentative({ isTentative: false, timeMode: timed })).toBe(false);
    expect(tentativeSpoken({ isTentative: true, timeMode: timed })).toBe(', tentative');
    expect(tentativeSpoken({ timeMode: timed })).toBe('');
  });

  it('halves the strength of a fill and gives a dashed edge in the own colour', () => {
    expect(softFill('rgba(21, 24, 48, 0.72)')).toBe('rgba(21, 24, 48, 0.36)');
    expect(softFill('#E8C87A')).toBe('rgba(232, 200, 122, 0.5)');
    expect(tentativeSurface({ isTentative: true, timeMode: timed }, 'rgba(1, 2, 3, 0.8)', '#7C9EF8')).toEqual({
      borderStyle: 'dashed',
      borderColor: '#7C9EF8',
      backgroundColor: 'rgba(1, 2, 3, 0.4)',
    });
    expect(tentativeSurface({ timeMode: timed }, 'rgba(1, 2, 3, 0.8)', '#7C9EF8')).toBeNull();
  });

  it.each([
    ['yozora', YOZORA_TOKENS],
    ['asazora', ASAZORA_TOKENS],
  ])('keeps 4.5:1 for text on the softer fill in %s', (_name, t) => {
    for (const ground of [t.sky, t.surface]) {
      const fill = over(softFill(t.glass), ground);
      for (const text of [t.textPrimary, t.textSecondary, t.textTertiary]) {
        expect(contrast(rgba(text).slice(0, 3), fill)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
