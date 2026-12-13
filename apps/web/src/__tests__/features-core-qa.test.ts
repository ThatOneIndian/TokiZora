import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  TauriCoreTransport,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  type CalendarItem,
  type Layer,
  type TauriInvokeFn,
} from '../bridge';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
beforeAll(async () => {
  await initWasm({ wasmBytes });
});

function fixed(
  id: string,
  calendarId: string,
  startUtc: string,
  endUtc: string,
  extra: Partial<CalendarItem> = {},
): CalendarItem {
  return {
    id,
    calendarId,
    externalId: 'ext-secret',
    icalUid: 'uid-secret',
    kind: 'event',
    title: `T-${id}`,
    notes: 'secret notes',
    location: 'secret place',
    timeMode: { kind: 'fixedUtc', startUtc, endUtc },
    buffers: { prepMin: 5, travelMin: 5, recoveryMin: 5 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'clean',
    ...extra,
  };
}

function layer(id: string, role: 'owner' | 'editor' | 'viewer' | 'free_busy'): Layer {
  return {
    id,
    name: `Layer ${id}`,
    colorHex: '#64D2C5',
    sharing: { ownerId: 'o', ownerDisplayName: 'O', myRole: role, members: [], remoteId: null },
    subscription: { showOnHome: true, colorOverride: null, muted: false },
  };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

async function make(items: CalendarItem[], storage = createMemoryStorage()) {
  const t = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: items });
  disposers.push(() => t.dispose());
  return { t, storage };
}

/** Tauri transport whose IPC is served by a real WASM engine, mirroring desktop IPC shapes. */
function tauriOver(engine: WasmCoreTransport): TauriCoreTransport {
  const invoke: TauriInvokeFn = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const a = (args ?? {}) as Record<string, any>;
    switch (cmd) {
      case 'tokizora_list_layers':
        return engine.listLayers() as T;
      case 'tokizora_get_engine_preferences':
        return engine.getEnginePreferences() as T;
      case 'tokizora_project_day':
        return engine.projectDay(a.dateStr, a.viewTz, a.quietHours, a.includeHiddenLayers) as T;
      case 'tokizora_project_range':
        return engine.projectRange(a.startDate, a.endDate, a.viewTz, a.quietHours, a.includeHiddenLayers) as T;
      default:
        throw new Error(`unmapped ${cmd}`);
    }
  };
  return new TauriCoreTransport({ invokeFn: invoke, listenFn: async () => () => {} } as never);
}

describe('features-core QA (real WASM path)', () => {
  it('recurring FixedUtc master is stamped with the default at create; flipping the pref moves nothing', async () => {
    const { t } = await make([]);
    const ny = fixed('ny', 'local', '2026-03-02T14:00:00Z', '2026-03-02T15:00:00Z', {
      rrule: 'FREQ=WEEKLY',
      originTz: 'America/New_York',
    });
    t.applyCommand({ kind: 'createItem', item: ny }, 1);
    expect(t.getItem('ny')?.recurrenceTzMode).toBe('origin');
    const snap = () => JSON.stringify(t.projectRange('2026-03-02', '2026-04-27', 'Asia/Tokyo'));
    const before = snap();
    t.applyCommand(
      { kind: 'setPreferences', preferences: { syncLocalOnlyItems: false, defaultRecurrenceTzMode: 'followCurrent' } },
      2,
    );
    expect(snap()).toBe(before);
    const ny2 = { ...ny, id: 'ny2' };
    t.applyCommand({ kind: 'createItem', item: ny2 }, 3);
    expect(t.getItem('ny2')?.recurrenceTzMode).toBe('followCurrent');
    expect(t.getItem('ny')?.recurrenceTzMode).toBe('origin');
  });

  it('free_busy never leaks titles, ids of providers, or zone hints through project* JSON', async () => {
    const m = fixed('m', 'fb', '2026-04-06T10:00:00Z', '2026-04-06T11:00:00Z', {
      rrule: 'FREQ=DAILY',
      originTz: 'Europe/Paris',
    });
    const fl = fixed('fl', 'fb', '', '', {
      timeMode: {
        kind: 'floatingLocal',
        startLocal: '2026-04-07T09:00:00',
        endLocal: '2026-04-07T10:00:00',
        originTz: 'Asia/Tokyo',
      },
    });
    const { t } = await make([m, fl]);
    t.applyCommand({ kind: 'upsertLayer', layer: layer('fb', 'free_busy') }, 0);
    const blob =
      JSON.stringify(t.projectRange('2026-04-05', '2026-04-12', 'UTC')) +
      JSON.stringify(t.projectDay('2026-04-07', 'UTC', null, true));
    for (const needle of ['secret', 'T-m', 'T-fl', 'Paris', 'Tokyo']) {
      expect(blob).not.toContain(needle);
    }
    expect(blob).toContain('"title":"Busy"');
  });

  it('both transports return identical shapes for listLayers / getEnginePreferences / projections', async () => {
    const { t } = await make([
      fixed('a', 'trip', '2026-04-10T10:00:00Z', '2026-04-10T11:00:00Z'),
      fixed('b', 'local', '2026-04-10T12:00:00Z', '2026-04-10T13:00:00Z'),
    ]);
    t.applyCommand({ kind: 'upsertLayer', layer: layer('trip', 'viewer') }, 0);
    t.applyCommand(
      { kind: 'setLayerSubscription', layerId: 'trip', subscription: { showOnHome: false, colorOverride: null, muted: true } },
      1,
    );
    const tauri = tauriOver(t);
    expect(await tauri.listLayers()).toEqual(t.listLayers());
    expect(await tauri.getEnginePreferences()).toEqual(t.getEnginePreferences());
    for (const hidden of [undefined, false, true]) {
      expect(await tauri.projectDay('2026-04-10', 'UTC', undefined, hidden)).toEqual(
        t.projectDay('2026-04-10', 'UTC', undefined, hidden),
      );
      expect(await tauri.projectRange('2026-04-09', '2026-04-11', 'Asia/Tokyo', undefined, hidden)).toEqual(
        t.projectRange('2026-04-09', '2026-04-11', 'Asia/Tokyo', undefined, hidden),
      );
    }
  });

  it('layers + prefs survive a reload from storage; leaving a viewer layer queues nothing', async () => {
    const { t, storage } = await make([fixed('a', 'trip', '2026-04-10T10:00:00Z', '2026-04-10T11:00:00Z')]);
    t.applyCommand({ kind: 'upsertLayer', layer: layer('trip', 'viewer') }, 0);
    t.applyCommand(
      { kind: 'setPreferences', preferences: { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'followCurrent' } },
      1,
    );
    const again = await make([], storage);
    expect(again.t.getEnginePreferences()).toEqual({ syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'followCurrent' });
    expect(again.t.listLayers()[0].sharing?.myRole).toBe('viewer');
    const r = again.t.applyCommand({ kind: 'deleteLayer', layerId: 'trip', cascade: true }, 2);
    expect(r.pendingSyncCount).toBe(0);
    expect(again.t.flushDueSync(1_000_000)).toEqual([]);
    // Typed errors for bad input, state untouched.
    const before = again.t.exportSnapshotJson();
    expect(() => again.t.applyCommand({ kind: 'deleteLayer', layerId: 'nope', cascade: false }, 3)).toThrow();
    expect(() =>
      again.t.applyCommand({ kind: 'upsertLayer', layer: { ...layer('x', 'owner'), colorHex: 'red' } }, 4),
    ).toThrow();
    expect(again.t.exportSnapshotJson()).toBe(before);
  });
});
