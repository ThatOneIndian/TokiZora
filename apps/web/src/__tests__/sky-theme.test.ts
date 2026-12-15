import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type QuietHoursSummary } from '../bridge';
import { getThemeTokens } from '../theme/tokens';
import { lightAt, skyCanvas, skyGradient, skyGridLine, themeForLight, type LightStop } from '../utils/skyTheme';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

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
/** A colour of the form `rgba(r, g, b, a)` laid over a canvas. */
const over = (line: string, canvas: number[]): number[] => {
  const [r, g, b, a] = line.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + canvas[i] * (1 - a));
};

const evenly = Array.from({ length: 97 }, (_, i) => ({ min: i * 15, light: Math.abs(1 - i / 48) < 1 ? 1 - Math.abs(1 - i / 48) : 0 }));

async function stopsFor(request: { viewTz: string; cityId?: string }): Promise<LightStop[]> {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: [], readLocale: MONDAY_24H });
  open.push(transport);
  return transport.ask({ method: 'skyLight', date: '2026-12-08', ...request });
}

describe('light of the day', () => {
  const stops: LightStop[] = [{ min: 0, light: 0 }, { min: 600, light: 1 }, { min: 1440, light: 0 }];

  it('is worked out between the two nearest stops', () => {
    expect(lightAt(stops, 0)).toBe(0);
    expect(lightAt(stops, 300)).toBe(0.5);
    expect(lightAt(stops, 600)).toBe(1);
    expect(lightAt(stops, 1440)).toBe(0);
  });

  it('is Asazora from half light on and Yozora below', () => {
    expect(themeForLight(stops, 299)).toBe('yozora');
    expect(themeForLight(stops, 300)).toBe('asazora');
    expect(themeForLight(stops, 1200)).toBe('yozora');
  });

  it('takes 7:00 to 18:00 as day while there is no answer', () => {
    expect(themeForLight(null, 6 * 60 + 59)).toBe('yozora');
    expect(themeForLight(null, 7 * 60)).toBe('asazora');
    expect(themeForLight(null, 17 * 60 + 59)).toBe('asazora');
    expect(themeForLight(null, 18 * 60)).toBe('yozora');
  });

  it('follows the real sky: night at midnight, Asazora at noon, in two cities', async () => {
    for (const request of [{ viewTz: 'America/Los_Angeles' }, { viewTz: 'Asia/Tokyo', cityId: 'tokyo' }]) {
      const real = await stopsFor(request);
      expect(real).toHaveLength(97);
      expect(themeForLight(real, 0)).toBe('yozora');
      expect(themeForLight(real, 12 * 60)).toBe('asazora');
    }
  });
});

describe('text and lines on the sky behind a day', () => {
  it('keeps the drawn theme\'s primary text at 4.5 to 1 on every one of the 97 stops, real and even', async () => {
    const real = [...(await stopsFor({ viewTz: 'America/Los_Angeles' })), ...(await stopsFor({ viewTz: 'Asia/Tokyo', cityId: 'tokyo' })), ...(await stopsFor({ viewTz: 'UTC', cityId: 'tromso' })), ...evenly];
    for (const stop of real) {
      const text = getThemeTokens(stop.light >= 0.5 ? 'asazora' : 'yozora').textPrimary;
      expect(contrast(rgb(text), rgb(skyCanvas(stop.light))), `light ${stop.light}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('runs from the night canvas to the day canvas', () => {
    expect(skyCanvas(0)).toBe('#0b0c1a');
    expect(skyCanvas(1)).toBe('#f6f5f0');
  });

  it('leaves a line that shows at every light', () => {
    for (const stop of evenly) {
      expect(contrast(over(skyGridLine(stop.light), rgb(skyCanvas(stop.light))), rgb(skyCanvas(stop.light))), `light ${stop.light}`).toBeGreaterThanOrEqual(1.1);
    }
  });
});

describe('gradient on the grid', () => {
  const quiet = (collapsed: boolean): QuietHoursSummary => ({
    startMin: 0,
    endMin: 360,
    collapsed,
    seamPx: 28,
    gridStartMin: collapsed ? 360 : 0,
    totalGridPx: collapsed ? 28 + 18 * 64 : 24 * 64,
    hiddenItemCount: 0,
    label: '✦ 6 quiet hours',
  });

  it('puts a stop at each quarter hour on an open grid', () => {
    const css = skyGradient(evenly, quiet(false), 64);
    expect(css.match(/#[0-9a-f]{6} /g)).toHaveLength(97);
    expect(css).toContain('#0b0c1a 0px');
    expect(css).toContain(`${24 * 64}px`);
  });

  it('squeezes the folded hours into the seam and leaves the stops inside it out', () => {
    const css = skyGradient(evenly, quiet(true), 64);
    // 0:00 and 6:00 stay, the 23 between them go; 6:00 is where the seam ends.
    expect(css.match(/#[0-9a-f]{6} /g)).toHaveLength(97 - 23);
    expect(css).toContain(' 28px');
    expect(css).toContain(`${28 + 18 * 64}px`);
    expect(css).not.toContain(' 64px,');
  });
});
