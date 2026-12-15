import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage } from '../bridge';
import { bandSpan, bandTitle } from '../utils/skyBands';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const clock = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

describe('band marks', () => {
  it('put each band where its own labels say, in the city zone', async () => {
    const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: [], readLocale: MONDAY_24H });
    open.push(transport);
    transport.applyCommand({ kind: 'setPreferences', preferences: { ...transport.getEnginePreferences(), skyCity: 'tokyo' } });
    const [day] = transport.ask({ method: 'sky', startDate: '2026-12-08', endDate: '2026-12-08' });
    expect(day.bands?.length).toBe(6);
    for (const band of day.bands!) {
      const span = bandSpan(band, '2026-12-08', 'Asia/Tokyo')!;
      expect(`${clock(span.startMin)} ${clock(span.endMin)}`).toBe(`${band.startLabel} ${band.endLabel}`);
    }
    expect(bandTitle(day.bands![2])).toBe(`Golden hour, ${day.bands![2].startLabel} to ${day.bands![2].endLabel}`);
  });

  it('move with the view zone and are cut at midnight', () => {
    const band = { startUtc: '2026-12-07T23:30:00Z', endUtc: '2026-12-08T00:30:00Z' };
    expect(bandSpan(band, '2026-12-08', 'UTC')).toEqual({ startMin: 0, endMin: 30 });
    expect(bandSpan(band, '2026-12-07', 'UTC')).toEqual({ startMin: 1410, endMin: 1440 });
    expect(bandSpan(band, '2026-12-08', 'Asia/Tokyo')).toEqual({ startMin: 510, endMin: 570 });
    expect(bandSpan(band, '2026-12-09', 'UTC')).toBeNull();
    expect(bandSpan(band, '2026-12-06', 'UTC')).toBeNull();
  });
});
