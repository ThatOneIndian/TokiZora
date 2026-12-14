import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, SNAPSHOT_STORAGE_KEY } from '../bridge';
import { SETUP_SEEN_KEY, claimFirstRun, hasNoSavedCalendar } from '../utils/firstRun';
import { setPreferencesCommand } from '../utils/layers';
import { MONDAY_24H, SUNDAY_12H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const NOW = Date.parse('2026-12-10T12:00:00Z');

describe('first-run setup', () => {
  it('is offered once: the mark is written before the sheet can show', () => {
    const store = createMemoryStorage();
    expect(hasNoSavedCalendar(store)).toBe(true);
    expect(claimFirstRun(store)).toBe(true);
    expect(store.getItem(SETUP_SEEN_KEY)).toBe('1');
    expect(claimFirstRun(store)).toBe(false);
  });

  it('is never offered where the browser will not keep the mark, or where a calendar exists', () => {
    const broken = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    expect(claimFirstRun(broken)).toBe(false);
    const mute = { getItem: () => null, setItem: () => undefined };
    expect(claimFirstRun(mute)).toBe(false);
    const saved = createMemoryStorage();
    saved.setItem(SNAPSHOT_STORAGE_KEY, '{"items":[]}');
    expect(hasNoSavedCalendar(saved)).toBe(false);
    expect(hasNoSavedCalendar(null)).toBe(false);
  });

  it('keeps every choice as the starting point: stored, nothing to undo, locale kept, same after a restart', async () => {
    const storage = createMemoryStorage();
    const t = await WasmCoreTransport.create({ wasmBytes, storage, readLocale: SUNDAY_12H });
    const before = t.listItems().length;
    t.applyCommand(setPreferencesCommand(t.getEnginePreferences(), { weekStart: 'saturday', holidays: ['jp'] }), NOW);
    expect(t.canUndo()).toBe(true);

    t.reloadFromSnapshot();
    expect(t.canUndo()).toBe(false);
    expect(t.canRedo()).toBe(false);
    expect(t.listItems()).toHaveLength(before);
    expect(t.getEnginePreferences()).toMatchObject({ weekStart: 'saturday', holidays: ['jp'] });
    expect(t.pendingSyncCount()).toBe(0);
    // The device locale is not lost with the old engine.
    expect(t.syncDeviceLocale()).toEqual(SUNDAY_12H());
    expect(t.exportSnapshot().preferences).toMatchObject({ weekStart: 'saturday', holidays: ['jp'] });

    const again = await WasmCoreTransport.create({ wasmBytes, storage, readLocale: MONDAY_24H });
    expect(again.getEnginePreferences()).toMatchObject({ weekStart: 'saturday', holidays: ['jp'] });
    expect(again.canUndo()).toBe(false);
  });
});
