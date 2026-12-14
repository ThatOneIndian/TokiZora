import { describe, expect, it } from 'vitest';
import {
  CoreBridge,
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  createMemoryStorage,
  switchOn,
} from '../bridge';
import { applyPreferencesPatch, sanitizePreferences, sanitizeSwitches } from '../bridge/preferences';
import { ASAZORA_TOKENS, YOZORA_TOKENS, type ThemeTokens } from '../theme/tokens';
import { busyShade, busyWords } from '../utils/busyShade';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const anyTz = () => true;

describe('view switches', () => {
  it('start empty, so every switch follows its default', () => {
    expect(DEFAULT_PREFERENCES.switches).toEqual({});
    expect(switchOn(DEFAULT_PREFERENCES, 'busyShading')).toBe(true);
    expect(switchOn({ switches: { busyShading: false } }, 'busyShading')).toBe(false);
  });

  it('drop unknown names and anything that is not a boolean', () => {
    expect(sanitizeSwitches({ busyShading: false, golden: true, other: 'yes' })).toEqual({ busyShading: false });
    expect(sanitizeSwitches({ busyShading: 'no' })).toEqual({});
    expect(sanitizeSwitches(['busyShading'])).toEqual({});
    expect(sanitizeSwitches(null)).toEqual({});
  });

  it('merge key by key when a patch arrives', () => {
    const set = applyPreferencesPatch(DEFAULT_PREFERENCES, { switches: { busyShading: false } }, anyTz);
    expect(set.switches).toEqual({ busyShading: false });
    const same = applyPreferencesPatch(set, { theme: 'asazora' }, anyTz);
    expect(same.switches).toEqual({ busyShading: false });
    const bad = applyPreferencesPatch(set, { switches: { busyShading: 3 } } as never, anyTz);
    expect(bad.switches).toEqual({ busyShading: false });
  });

  it('load from preferences saved before they existed', () => {
    const old = { theme: 'asazora', viewTz: 'UTC', secondaryTimeZones: [], viewMode: 'day', quietHoursCollapsed: false, tbdDrawerOpen: false };
    expect(sanitizePreferences(old, DEFAULT_PREFERENCES).switches).toEqual({});
  });

  it('are saved and come back after a restart', async () => {
    const storage = createMemoryStorage();
    const first = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
    first.updatePreferences({ switches: { busyShading: false } });
    first.dispose();
    expect(JSON.parse(storage.getItem(PREFERENCES_STORAGE_KEY)!).switches).toEqual({ busyShading: false });
    const second = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
    expect(second.getPreferences().switches).toEqual({ busyShading: false });
    second.dispose();
  });
});

describe('busy shade', () => {
  it('grows with the level and is nothing for an open day', () => {
    const alphas = [0, 1, 2, 3].map((level) => {
      const shade = busyShade(level, YOZORA_TOKENS.goldSoft);
      return shade ? Number(/,\s*([\d.]+)\)$/.exec(shade)![1]) : 0;
    });
    expect(alphas[0]).toBe(0);
    expect(alphas[1]).toBeGreaterThan(0);
    expect(alphas[2]).toBeGreaterThan(alphas[1]);
    expect(alphas[3]).toBeGreaterThan(alphas[2]);
    expect(busyShade(9, YOZORA_TOKENS.goldSoft)).toBe(busyShade(3, YOZORA_TOKENS.goldSoft));
  });

  it('is told in words from level 2', () => {
    expect([0, 1, 2, 3].map(busyWords)).toEqual(['', '', 'busy', 'very busy']);
  });
});

type Rgba = [number, number, number, number];

function parse(color: string): Rgba {
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (rgba) {
    return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  }
  const n = parseInt(color.slice(1, 7), 16);
  const alpha = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

/** `top` laid over the opaque `under`. */
function over(top: string, under: Rgba): Rgba {
  const [r, g, b, a] = parse(top);
  return [0, 1, 2].map((i) => [r, g, b][i] * a + under[i] * (1 - a)).concat(1) as Rgba;
}

function ratio(a: Rgba, b: Rgba): number {
  const lum = ([r, g, bl]: Rgba): number => {
    const ch = (v: number): number => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each([YOZORA_TOKENS, ASAZORA_TOKENS] as ThemeTokens[])('contrast on busy cells ($mode)', (tokens) => {
  const surface = parse(tokens.surface);
  const accents = [
    ['gold', tokens.goldSoft, tokens.gold],
    ['blue', tokens.blueSoft, tokens.blue],
    ['teal', tokens.tealSoft, tokens.teal],
    ['rose', tokens.roseSoft, tokens.rose],
    ['coral', tokens.coralSoft, tokens.coral],
  ] as const;

  it.each([0, 1, 2, 3])('keeps text readable at level %i', (level) => {
    const shade = busyShade(level, tokens.goldSoft);
    const cell = shade ? over(shade, surface) : surface;
    expect(ratio(parse(tokens.textPrimary) as Rgba, cell), 'day number').toBeGreaterThanOrEqual(7);
    expect(ratio(parse(tokens.textSecondary) as Rgba, cell), 'pill time').toBeGreaterThanOrEqual(4.5);
    expect(ratio(parse(tokens.textTertiary) as Rgba, cell), 'quiet text').toBeGreaterThanOrEqual(4.5);
    expect(ratio(parse(tokens.goldText) as Rgba, over(tokens.goldSoft, cell)), "today's mark").toBeGreaterThanOrEqual(4.5);
    for (const [name, soft, accent] of accents) {
      const pill = over(soft, cell);
      expect(ratio(parse(tokens.textPrimary) as Rgba, pill), `${name} pill title`).toBeGreaterThanOrEqual(7);
      expect(ratio(parse(tokens.textSecondary) as Rgba, pill), `${name} pill time`).toBeGreaterThanOrEqual(4.5);
      // Ribbons and holiday pills are the accent at 16 to 18 percent.
      const ribbon = over(`${accent}2E`, cell);
      expect(ratio(parse(tokens.textPrimary) as Rgba, ribbon), `${name} ribbon`).toBeGreaterThanOrEqual(7);
    }
  });

  it("stays weaker than today's mark", () => {
    expect(parse(busyShade(3, tokens.goldSoft)!)[3]).toBeLessThan(parse(tokens.goldSoft)[3]);
  });
});
