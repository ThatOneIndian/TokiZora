import { afterEach, describe, expect, it } from 'vitest';
import { SNAPSHOT_STORAGE_KEY, WasmCoreTransport, createMemoryStorage, type SkyCity, type SkyDay } from '../bridge';
import { matchCities, moonLitOnRight, moonLitPath, principalPhaseName, skySentence } from '../utils/moon';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

describe('moon path', () => {
  it('draws nothing for a new moon and the whole circle for a full one', () => {
    expect(moonLitPath(0, true, 10)).toBe('');
    expect(moonLitPath(0.01, true, 10)).toBe('');
    const full = moonLitPath(1, true, 10);
    expect(full).not.toContain('L');
    expect(full.match(/A 10 10 0 1 1/g)).toHaveLength(2);
  });

  it('draws a quarter as a half circle with a straight edge', () => {
    expect(moonLitPath(0.5, true, 10)).toBe('M 10 0 A 10 10 0 0 1 10 20 L 10 0 Z');
    expect(moonLitPath(0.5, false, 10)).toBe('M 10 0 A 10 10 0 0 0 10 20 L 10 0 Z');
  });

  it('closes a crescent with an ellipse bulging outwards and a gibbous moon with one bulging inwards', () => {
    // 14 percent: the ellipse is 72 percent as wide as the disc and curves the same way as the lit side.
    expect(moonLitPath(0.14, true, 10)).toBe('M 10 0 A 10 10 0 0 1 10 20 A 7.2 10 0 0 0 10 0 Z');
    expect(moonLitPath(0.8, true, 10)).toBe('M 10 0 A 10 10 0 0 1 10 20 A 6 10 0 0 1 10 0 Z');
  });

  it('is the same shape the other way round when mirrored', () => {
    expect(moonLitPath(0.14, false, 10)).toBe('M 10 0 A 10 10 0 0 0 10 20 A 7.2 10 0 0 1 10 0 Z');
    expect(moonLitPath(0.8, false, 10)).toBe('M 10 0 A 10 10 0 0 0 10 20 A 6 10 0 0 0 10 0 Z');
  });

  it('lights the right side while waxing, and the left one south of the equator', () => {
    expect(moonLitOnRight(true, 35)).toBe(true);
    expect(moonLitOnRight(false, 35)).toBe(false);
    expect(moonLitOnRight(true, -33)).toBe(false);
    expect(moonLitOnRight(false, -33)).toBe(true);
  });

  it('keeps its centre when asked to', () => {
    expect(moonLitPath(0.5, true, 10, 12, 12)).toBe('M 12 2 A 10 10 0 0 1 12 22 L 12 2 Z');
  });
});

const city = (id: string, name: string, country: string): SkyCity => ({ id, name, country, tz: 'UTC', lat: 0, lon: 0 });
const cities = [city('bogota', 'Bogotá', 'Colombia'), city('sao-paulo', 'São Paulo', 'Brazil'), city('tokyo', 'Tokyo', 'Japan'), city('kyoto', 'Kyoto', 'Japan'), city('santiago', 'Santiago', 'Chile')];

describe('city search', () => {
  it('matches without accents or case', () => {
    expect(matchCities(cities, 'bogota', 12).map((c) => c.id)).toEqual(['bogota']);
    expect(matchCities(cities, 'SAO', 12).map((c) => c.id)).toEqual(['sao-paulo']);
    expect(matchCities(cities, 'são p', 12).map((c) => c.id)).toEqual(['sao-paulo']);
  });

  it('puts names that start with the text before those that contain it, then countries', () => {
    expect(matchCities(cities, 'san', 12).map((c) => c.id)).toEqual(['santiago']);
    expect(matchCities(cities, 'to', 12).map((c) => c.id)).toEqual(['tokyo', 'kyoto']);
    expect(matchCities(cities, 'japan', 12).map((c) => c.id)).toEqual(['tokyo', 'kyoto']);
  });

  it('shows the start of the list when nothing is typed, and no more than asked for', () => {
    expect(matchCities(cities, '  ', 2).map((c) => c.id)).toEqual(['bogota', 'sao-paulo']);
  });
});

const day = (extra: Partial<SkyDay> = {}): SkyDay => ({
  date: '2026-12-22',
  moon: { phase: 'waxingCrescent', name: 'Waxing crescent', lit: 0.14, isWaxing: true },
  sunriseLabel: '6:47',
  sunsetLabel: '16:44',
  ...extra,
});

describe('spoken sky', () => {
  it('says the moon and the sun in one sentence', () => {
    expect(skySentence(day())).toBe('Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44.');
  });

  it('says the polar text when the sun neither rises nor sets', () => {
    expect(skySentence(day({ sunriseLabel: undefined, sunsetLabel: undefined, polar: 'Down all day' }))).toBe('Waxing crescent, 14% lit. Down all day.');
  });

  it('names a phase only on the four principal ones', () => {
    expect(principalPhaseName(day())).toBeNull();
    expect(principalPhaseName(day({ moon: { phase: 'full', name: 'Full moon', lit: 1, isWaxing: true } }))).toBe('Full moon');
    expect(principalPhaseName(undefined)).toBeNull();
  });
});

describe('the chosen city', () => {
  async function start() {
    const storage = createMemoryStorage();
    const transport = await WasmCoreTransport.create({ wasmBytes, storage, seedItems: [], readLocale: MONDAY_24H });
    open.push(transport);
    const choose = (skyCity: string | null) =>
      transport.applyCommand({ kind: 'setPreferences', preferences: { ...transport.getEnginePreferences(), skyCity } });
    const days = (date: string) => transport.ask({ method: 'sky', startDate: date, endDate: date });
    return { storage, choose, days, transport };
  }

  it('shows nothing until one is chosen, the sky of that city after, and really nothing once cleared', async () => {
    const { storage, choose, days, transport } = await start();
    expect(days('2026-12-22')).toEqual([]);
    choose('tokyo');
    expect(days('2026-12-22')[0].sunriseLabel).toBe('06:47');
    choose(null);
    expect(days('2026-12-22')).toEqual([]);
    expect(transport.getEnginePreferences().skyCity ?? null).toBeNull();
    expect(JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!).preferences?.skyCity ?? null).toBeNull();
  });

  it('is the same for a northern and a southern city in how the moon is lit', async () => {
    const { choose, days } = await start();
    choose('sydney');
    const [sydney] = days('2026-12-17');
    choose('tokyo');
    const [tokyo] = days('2026-12-17');
    expect(sydney.moon.isWaxing).toBe(tokyo.moon.isWaxing);
    expect(sydney.moon.phase).toBe('firstQuarter');
    expect(moonLitPath(sydney.moon.lit, moonLitOnRight(sydney.moon.isWaxing, -33.9), 10)).not.toBe(
      moonLitPath(tokyo.moon.lit, moonLitOnRight(tokyo.moon.isWaxing, 35.7), 10),
    );
  });
});
