import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  TauriCoreTransport,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  type CalendarItem,
  type Command,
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
    externalId: null,
    icalUid: null,
    kind: 'event',
    title: id,
    notes: 'private notes',
    location: 'private place',
    timeMode: { kind: 'fixedUtc', startUtc, endUtc },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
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
    sharing: {
      ownerId: 'u-owner',
      ownerDisplayName: 'Aiko',
      myRole: role,
      members: [{ memberId: 'u-owner', displayName: 'Aiko', role: 'owner', handle: 'aiko' }],
      remoteId: 'remote-1',
    },
    subscription: { showOnHome: true, colorOverride: null, muted: false },
  };
}

/** Fake Tauri IPC whose handlers run a *real* WASM engine (via a second transport instance). */
function ipcBackedBy(engine: WasmCoreTransport): TauriInvokeFn {
  return async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const a = (args ?? {}) as Record<string, any>;
    try {
      switch (cmd) {
        case 'tokizora_list_layers':
          return engine.listLayers() as T;
        case 'tokizora_get_engine_preferences':
          return engine.getEnginePreferences() as T;
        case 'tokizora_apply_command':
          return engine.applyCommand(a.command, a.nowMs ?? null) as T;
        case 'tokizora_project_day':
          return engine.projectDay(a.dateStr, a.viewTz, a.quietHours, a.includeHiddenLayers) as T;
        case 'tokizora_project_range':
          return engine.projectRange(
            a.startDate,
            a.endDate,
            a.viewTz,
            a.quietHours,
            a.includeHiddenLayers,
          ) as T;
        case 'tokizora_undo':
          return engine.undo(a.nowMs ?? null) as T;
        case 'tokizora_pending_sync_count':
          return engine.pendingSyncCount() as T;
        default:
          throw new Error(`unmapped command ${cmd}`);
      }
    } catch (err) {
      // Mirror the desktop IPC error shape ({ kind, message }).
      const e = err as Error & { kind?: string };
      throw { kind: e.kind ?? 'serializationError', message: e.message };
    }
  };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

async function wasmTransport(items: CalendarItem[]): Promise<WasmCoreTransport> {
  const t = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
    wasmBytes,
    storage: createMemoryStorage(),
    seedItems: items,
  });
  disposers.push(() => t.dispose());
  return t;
}

const SEED = [
  fixed('mine', 'local', '2026-04-10T10:00:00Z', '2026-04-10T11:00:00Z'),
  fixed('trip-dinner', 'trip', '2026-04-10T12:00:00Z', '2026-04-10T13:00:00Z'),
];

describe('layers + engine preferences over the bridge', () => {
  it('WasmCoreTransport: upsert layer, role enforcement, hidden layers, colours, undo', async () => {
    const t = await wasmTransport(SEED);
    expect(t.getEnginePreferences()).toEqual({
      syncLocalOnlyItems: false,
      defaultRecurrenceTzMode: 'origin',
    });
    // Implicit layers are listed before any layer is stored.
    expect(t.listLayers().map((l) => l.id).sort()).toEqual(['local', 'trip']);

    t.applyCommand({ kind: 'upsertLayer', layer: layer('trip', 'viewer') }, 1_000);
    const stored = t.listLayers().find((l) => l.id === 'trip')!;
    expect(stored.sharing?.myRole).toBe('viewer');

    // Viewer layer: typed error, nothing changes.
    const before = t.exportSnapshotJson();
    let caught: (Error & { kind?: string }) | null = null;
    try {
      t.applyCommand({ kind: 'deleteItem', itemId: 'trip-dinner' }, 2_000);
    } catch (e) {
      caught = e as Error & { kind?: string };
    }
    expect(caught?.kind).toBe('layerReadOnly');
    expect(t.exportSnapshotJson()).toBe(before);

    const day = t.projectDay('2026-04-10', 'UTC');
    const dinner = day.timedItems.find((x) => x.item.id === 'trip-dinner')!;
    expect(dinner.readOnly).toBe(true);
    expect(dinner.layerColor).toBe('#64D2C5');

    // Hide the layer from home; opt back in with includeHiddenLayers.
    t.applyCommand(
      {
        kind: 'setLayerSubscription',
        layerId: 'trip',
        subscription: { showOnHome: false, colorOverride: '#E684A7', muted: false },
      },
      3_000,
    );
    expect(t.projectDay('2026-04-10', 'UTC').timedItems.map((x) => x.item.id)).toEqual(['mine']);
    const withHidden = t.projectDay('2026-04-10', 'UTC', null, true);
    expect(withHidden.timedItems.map((x) => x.item.id).sort()).toEqual(['mine', 'trip-dinner']);
    expect(withHidden.timedItems.find((x) => x.item.id === 'trip-dinner')?.layerColor).toBe('#E684A7');
    expect(t.projectRange('2026-04-10', '2026-04-11', 'UTC').days[0].timedItems).toHaveLength(1);
    expect(t.projectRange('2026-04-10', '2026-04-11', 'UTC', null, true).days[0].timedItems).toHaveLength(2);

    t.undo(4_000);
    expect(t.projectDay('2026-04-10', 'UTC').timedItems).toHaveLength(2);
  });

  it('free_busy layers project untitled busy blocks through the bridge', async () => {
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: SEED,
    });
    disposers.push(() => bridge.dispose());
    bridge.applyCommand({ kind: 'upsertLayer', layer: layer('trip', 'free_busy') }, 0);
    const day = bridge.projectDay('2026-04-10', 'Asia/Tokyo');
    const busy = day.timedItems.find((t) => t.busyOnly)!;
    expect(busy.item.title).toBe('Busy');
    expect(busy.item.notes).toBe('');
    expect(busy.item.location).toBe('');
    expect(busy.item.id).toBe('trip-dinner');
    expect(JSON.stringify(busy)).not.toMatch(/private/);
  });

  it('engine preferences: local-only suppression, opt-in, undo; round-trips the snapshot', async () => {
    const local = fixed('l', 'local', '2026-04-10T10:00:00Z', '2026-04-10T11:00:00Z', {
      syncState: 'localOnly',
    });
    const storage = createMemoryStorage();
    const t = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: [] });
    disposers.push(() => t.dispose());
    expect(t.applyCommand({ kind: 'createItem', item: local }, 1_000).pendingSyncCount).toBe(0);

    const optIn: Command = {
      kind: 'setPreferences',
      preferences: { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'followCurrent' },
    };
    const r = t.applyCommand(optIn, 2_000);
    expect(r.pendingSyncCount).toBe(0); // never retro-flushes
    expect(t.getEnginePreferences()).toEqual(optIn.preferences);
    expect(t.exportSnapshot().preferences).toEqual(optIn.preferences);

    const edited = { ...local, title: 'edited' };
    expect(t.applyCommand({ kind: 'updateItem', item: edited }, 3_000).pendingSyncCount).toBe(1);

    t.undo(3_500);
    t.undo(4_000);
    expect(t.getEnginePreferences().syncLocalOnlyItems).toBe(false);

    // Reload from the persisted snapshot keeps layers + preferences.
    t.applyCommand(optIn, 5_000);
    t.applyCommand({ kind: 'upsertLayer', layer: layer('trip', 'editor') }, 6_000);
    const reloaded = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage });
    disposers.push(() => reloaded.dispose());
    expect(reloaded.getEnginePreferences()).toEqual(optIn.preferences);
    expect(reloaded.listLayers().some((l) => l.id === 'trip')).toBe(true);
    expect(reloaded.exportSnapshotJson()).toBe(t.exportSnapshotJson());
  });

  it('origin-anchored recurrence: view-tz invariance and followCurrent through the bridge', async () => {
    const master = fixed('ny', 'local', '2026-03-02T14:00:00Z', '2026-03-02T15:00:00Z', {
      rrule: 'FREQ=WEEKLY',
      originTz: 'America/New_York',
    });
    const t = await wasmTransport([master]);
    const labels = () =>
      t
        .projectRange('2026-03-02', '2026-03-16', 'Asia/Tokyo')
        .days.flatMap((d) => d.timedItems.map((x) => x.startLabel));
    expect(labels()).toEqual(['23:00', '22:00', '22:00']);
    t.applyCommand({ kind: 'updateItem', item: { ...master, recurrenceTzMode: 'followCurrent' } }, 1);
    expect(labels()).toEqual(['23:00', '23:00', '23:00']);
    // Legacy master without originTz is unchanged (view-tz expansion).
    t.applyCommand(
      { kind: 'updateItem', item: { ...master, originTz: null, recurrenceTzMode: null } },
      2,
    );
    expect(labels()).toEqual(['23:00', '23:00', '23:00']);
  });

  it('TauriCoreTransport matches WasmCoreTransport for the new methods and error kinds', async () => {
    const viaWasm = await wasmTransport(SEED);
    const ipcEngine = await wasmTransport(SEED);
    const tauri = new TauriCoreTransport({ invokeFn: ipcBackedBy(ipcEngine) });

    const cmds: Command[] = [
      { kind: 'upsertLayer', layer: layer('trip', 'viewer') },
      {
        kind: 'setLayerSubscription',
        layerId: 'local',
        subscription: { showOnHome: true, colorOverride: '#7C9EF8', muted: true },
      },
      {
        kind: 'setPreferences',
        preferences: { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'origin' },
      },
    ];
    for (const [i, cmd] of cmds.entries()) {
      const a = viaWasm.applyCommand(cmd, 1_000 * (i + 1));
      const b = await tauri.applyCommand(cmd, 1_000 * (i + 1));
      expect(b).toEqual(a);
    }
    expect(await tauri.listLayers()).toEqual(viaWasm.listLayers());
    expect(await tauri.getEnginePreferences()).toEqual(viaWasm.getEnginePreferences());
    expect(await tauri.projectDay('2026-04-10', 'UTC', null, true)).toEqual(
      viaWasm.projectDay('2026-04-10', 'UTC', null, true),
    );
    expect(await tauri.projectRange('2026-04-10', '2026-04-11', 'UTC')).toEqual(
      viaWasm.projectRange('2026-04-10', '2026-04-11', 'UTC'),
    );

    // Typed read-only error survives the IPC normalisation with the same kind.
    const del: Command = { kind: 'deleteItem', itemId: 'trip-dinner' };
    await expect(tauri.applyCommand(del, 9_000)).rejects.toMatchObject({ kind: 'layerReadOnly' });
    expect(() => viaWasm.applyCommand(del, 9_000)).toThrowError(/read-only/);
  });
});
