import { describe, expect, it } from 'vitest';
import { switchOn, type CalendarItem } from '../bridge';
import { ASAZORA_TOKENS, YOZORA_TOKENS } from '../theme/tokens';
import { fade, isRepeating, softEdge, softFill } from '../utils/soften';

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (channels: number[]): number => {
  const [r, g, b] = channels.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (colour: string, under: number[]): number[] => {
  const [r, g, b, a] = colour.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
};

describe('softening', () => {
  it('multiplies the opacity of rgba, #rrggbb and #rrggbbaa colours', () => {
    expect(fade('rgba(21, 24, 48, 0.72)', 0.6)).toBe('rgba(21, 24, 48, 0.432)');
    expect(fade('#7C9EF8', 0.6)).toBe('rgba(124, 158, 248, 0.6)');
    expect(fade('#7C9EF826', 0.6)).toBe('rgba(124, 158, 248, 0.089)');
    expect(fade('rgb(1, 2, 3)', 0.5)).toBe('rgba(1, 2, 3, 0.5)');
  });

  it('leaves what it cannot read as it was', () => {
    expect(fade('transparent', 0.6)).toBe('transparent');
    expect(fade('var(--x)', 0.6)).toBe('var(--x)');
  });

  it('keeps 60 percent of a fill and half of an edge', () => {
    expect(softFill('rgba(0, 0, 0, 0.5)')).toBe('rgba(0, 0, 0, 0.3)');
    expect(softEdge('rgba(0, 0, 0, 0.5)')).toBe('rgba(0, 0, 0, 0.25)');
  });

  it('counts occurrences, series masters and projected repeating items, not one-off plans', () => {
    const item = (extra: Partial<CalendarItem>): CalendarItem => ({ recurrenceMasterId: null, rrule: null, ...extra }) as CalendarItem;
    expect(isRepeating(item({}))).toBe(false);
    expect(isRepeating(item({ recurrenceMasterId: 'm1' }))).toBe(true);
    expect(isRepeating(item({ rrule: 'FREQ=WEEKLY' }))).toBe(true);
    expect(isRepeating(item({}), true)).toBe(true);
  });

  it('is off until the switch is turned on', () => {
    expect(switchOn({ switches: {} }, 'softenRepeating')).toBe(false);
    expect(switchOn({ switches: { softenRepeating: true } }, 'softenRepeating')).toBe(true);
  });

  it('leaves the text of a softened card at 4.5 to 1 in both themes, over the grid well', () => {
    for (const tokens of [YOZORA_TOKENS, ASAZORA_TOKENS]) {
      for (const base of [tokens.glass, tokens.elevated]) {
        const card = over(softFill(base), rgb(tokens.surface));
        for (const text of [tokens.textPrimary, tokens.textSecondary, tokens.textTertiary, tokens.tealText, tokens.goldText]) {
          expect(contrast(rgb(text), card), `${tokens.mode} ${text} on ${base}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('leaves month pill titles readable on a softened tint', () => {
    for (const tokens of [YOZORA_TOKENS, ASAZORA_TOKENS]) {
      for (const tint of [tokens.blueSoft, tokens.goldSoft, tokens.tealSoft, tokens.roseSoft]) {
        expect(contrast(rgb(tokens.textPrimary), over(softFill(tint), rgb(tokens.surface)))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
