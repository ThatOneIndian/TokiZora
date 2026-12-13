import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CORE_BRIDGE_TRANSPORT_METHODS,
  CoreBridge,
  DEFAULT_PREFERENCES,
  SNAPSHOT_STORAGE_KEY,
  TauriCoreTransport,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type CalendarItem,
  type TauriInvokeFn,
  type TravelEstimate,
  type TravelPlan,
  type TravelSettings,
} from '../bridge';
import { MONDAY_24H } from './fixtures/locale';

beforeAll(async () => {
  await initWasm({
    wasmBytes: readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm')),
  });
});

const TZ = 'America/Los_Angeles';
const DAY = '2026-04-10';
/** 2026-04-09T12:00:00Z. */
const NOW = 1_775_736_000_000;

function fixed(id: string, title: string, location: string, start: string, end: string): CalendarItem {
  return {
    id,
    calendarId: 'local',
    externalId: null,
    icalUid: null,
    kind: 'event',
    title,
    notes: '',
    location,
    timeMode: { kind: 'fixedUtc', startUtc: start, endUtc: end },
    buffers: { prepMin: 0, travelMin: 10, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'clean',
  };
}

const SEED = [
  fixed('a', 'Design Review', 'Office', '2026-04-10T16:00:00Z', '2026-04-10T17:00:00Z'),
  fixed('b', 'Lunch', 'Cafe', '2026-04-10T19:00:00Z', '2026-04-10T20:00:00Z'),
];

const SETTINGS: TravelSettings = {
  enabled: true,
  defaultMode: 'transit',
  homeAddress: '1 Home St',
  workAddress: null,
};
const PLAN: TravelPlan = { mode: 'transit', origin: { kind: 'auto' } };

async function wasmTransport(storage = createMemoryStorage()) {
  return WasmCoreTransport.create({ readLocale: MONDAY_24H,
    storage,
    seedItems: SEED,
    defaultPreferences: DEFAULT_PREFERENCES,
  });
}

/** Routes the `tokizora_*` travel IPC commands (and the few others used) to a real engine. */
function backendInvoke(backend: WasmCoreTransport, log: string[] = []): TauriInvokeFn {
  const now = (a?: Record<string, unknown>) => (a?.nowMs as number | null) ?? undefined;
  return (async (cmd: string, a?: Record<string, unknown>) => {
    log.push(cmd);
    switch (cmd) {
      case 'tokizora_apply_command':
        return backend.applyCommand(a!.command as never, now(a));
      case 'tokizora_get_travel_state':
        return backend.getTravelState();
      case 'tokizora_plan_travel_requests':
        return backend.planTravelRequests(
          a!.startDate as string,
          a!.endDate as string,
          a!.viewTz as string,
          now(a),
        );
      case 'tokizora_apply_travel_estimates':
        return backend.applyTravelEstimates(
          a!.estimates as TravelEstimate[],
          a!.recordHistory as boolean,
          now(a),
        );
      case 'tokizora_project_day':
        return backend.projectDay(a!.dateStr as string, a!.viewTz as string, null);
      case 'tokizora_undo':
        return backend.undo(now(a));
      case 'tokizora_redo':
        return backend.redo(now(a));
      case 'tokizora_pending_sync_count':
        return backend.pendingSyncCount();
      case 'tokizora_pending_sync_operations':
        return backend.pendingSyncOperations();
      default:
        throw new Error(`Unhandled mock command ${cmd}`);
    }
  }) as TauriInvokeFn;
}

function answer(r: { itemId: string; originLabel: string; inputFingerprint: string }, minutes: number): TravelEstimate {
  return {
    itemId: r.itemId,
    minutes,
    provider: 'mock',
    originLabel: r.originLabel,
    inputFingerprint: r.inputFingerprint,
    computedAtMs: NOW,
  };
}

/** The same user journey, driven through any (a)sync transport shape. */
async function scenario(t: AsyncCoreBridgeTransport) {
  const out: Record<string, unknown> = {};
  out.initial = await t.getTravelState();
  out.settingsRes = await t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
  out.planRes = await t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 1100);
  out.state = await t.getTravelState();
  const reqs = await t.planTravelRequests(DAY, DAY, TZ, NOW);
  out.reqs = reqs;
  const bad = { ...answer(reqs[0], 99), inputFingerprint: 'ffffffffffffffff' };
  out.rejected = await t.applyTravelEstimates([bad], true, NOW);
  out.applied = await t.applyTravelEstimates([answer(reqs[0], 33)], false, NOW);
  const day = await t.projectDay(DAY, TZ);
  out.projected = day.timedItems.map((i) => ({
    id: i.item.id,
    travelMin: i.item.buffers.travelMin,
    wing: i.travelWing?.durationMin ?? null,
    auto: i.travelAuto ?? null,
  }));
  out.later = await t.planTravelRequests(DAY, DAY, TZ, NOW + 60_000);
  out.pending = await t.pendingSyncCount();
  out.offRes = await t.applyCommand(
    { kind: 'setTravelSettings', settings: { ...SETTINGS, enabled: false } },
    1200,
  );
  out.offProjected = (await t.projectDay(DAY, TZ)).timedItems.map((i) => i.item.buffers.travelMin);
  await expect(
    t.applyCommand({ kind: 'setTravelPlan', itemId: 'nope', plan: PLAN }, 1300),
  ).rejects.toMatchObject({ kind: 'itemNotFound' });
  return out;
}

describe('travel bridge (real WASM engine)', () => {
  it('has the travel methods on the transport contract', () => {
    for (const m of ['getTravelState', 'planTravelRequests', 'applyTravelEstimates'] as const) {
      expect(CORE_BRIDGE_TRANSPORT_METHODS).toContain(m);
    }
  });

  it('plans, applies, projects and restores manual buffers (WasmCoreTransport)', async () => {
    const t = await wasmTransport();
    const out = (await scenario(toAsyncTransport(t))) as Record<string, any>;
    expect(out.initial.settings.enabled).toBe(false);
    expect(out.initial.plans).toEqual({});
    expect(out.settingsRes.pendingSyncCount).toBe(0);
    expect(out.state.plans.b.origin).toEqual({ kind: 'auto' });
    expect(out.reqs).toHaveLength(1);
    expect(out.reqs[0]).toMatchObject({
      itemId: 'b',
      destination: 'Cafe',
      originAddress: 'Office',
      originLabel: 'From Design Review',
      mode: 'transit',
      reason: 'missing',
    });
    expect(out.rejected).toMatchObject({ accepted: [], rejected: ['b'] });
    expect(out.applied).toMatchObject({ accepted: ['b'], rejected: [] });
    const b = out.projected.find((p: any) => p.id === 'b');
    expect(b).toMatchObject({ travelMin: 33, wing: 33 });
    expect(b.auto).toEqual({ minutes: 33, provider: 'mock', originLabel: 'From Design Review', stale: false });
    expect(out.projected.find((p: any) => p.id === 'a')).toMatchObject({ travelMin: 10, auto: null });
    expect(out.later).toEqual([]); // fresh estimate => nothing to request
    expect(out.pending).toBe(0);
    expect(out.offProjected).toEqual([10, 10]);
  });

  it('background estimates skip Undo history; recorded ones are undoable', async () => {
    const t = await wasmTransport();
    t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 1100);
    const [req] = t.planTravelRequests(DAY, DAY, TZ, NOW);

    t.applyTravelEstimates([answer(req, 20)], false, NOW);
    expect(t.getTravelState().plans.b.estimate?.minutes).toBe(20);
    t.undo(2000); // undoes SetTravelPlan, not the background estimate
    expect(t.getTravelState().plans).toEqual({});
    t.redo(2100);
    expect(t.canRedo()).toBe(false);

    const res = t.applyTravelEstimates([answer(req, 45)], true, NOW);
    expect(res.mutation.undoLabel).toBe('Refresh travel times');
    expect(res.mutation.canUndo).toBe(true);
    t.undo(3000);
    // Back to the plan as the user left it (the earlier background estimate was not history).
    expect(t.getTravelState().plans.b.estimate).toBeUndefined();
    expect(t.canRedo()).toBe(true);
    t.redo(3100);
    expect(t.getTravelState().plans.b.estimate?.minutes).toBe(45);
    expect(t.pendingSyncCount()).toBe(0);
    expect(t.pendingSyncOperations()).toEqual([]);
  });

  it('persists travel settings, plans and estimates across reloads (legacy snapshots stay clean)', async () => {
    const storage = createMemoryStorage();
    const t = await wasmTransport(storage);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).not.toContain('travelSettings');
    t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 1100);
    const [req] = t.planTravelRequests(DAY, DAY, TZ, NOW);
    t.applyTravelEstimates([answer(req, 27)], false, NOW);
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toContain('"minutes":27');
    t.dispose();

    const reloaded = await WasmCoreTransport.create({ readLocale: MONDAY_24H, storage, defaultPreferences: DEFAULT_PREFERENCES });
    const state = reloaded.getTravelState();
    expect(state.settings).toMatchObject({ enabled: true, homeAddress: '1 Home St' });
    expect(state.plans.b.estimate).toMatchObject({ minutes: 27, provider: 'mock' });
    const day = reloaded.projectDay(DAY, TZ);
    expect(day.timedItems.find((i) => i.item.id === 'b')?.travelAuto?.minutes).toBe(27);
  });

  it('CoreBridge facade delegates the travel methods', async () => {
    const bridge = CoreBridge.fromTransport(await wasmTransport());
    bridge.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    bridge.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 1100);
    expect(bridge.getTravelState().plans.b.mode).toBe('transit');
    const reqs = bridge.planTravelRequests(DAY, DAY, TZ, NOW);
    expect(bridge.applyTravelEstimates([answer(reqs[0], 12)], false, NOW).accepted).toEqual(['b']);
    expect(() => bridge.planTravelRequests(DAY, DAY, 'Mars/Olympus', NOW)).toThrow();
    bridge.dispose();
  });
});

describe('travel parity: TauriCoreTransport vs WasmCoreTransport', () => {
  it('maps to the exact tokizora_* IPC commands and argument names', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const tauri = new TauriCoreTransport({
      invokeFn: (async (cmd: string, args?: Record<string, unknown>) => {
        calls.push({ cmd, args });
        return {};
      }) as TauriInvokeFn,
    });
    await tauri.getTravelState();
    await tauri.planTravelRequests(DAY, DAY, TZ, 5);
    await tauri.planTravelRequests(DAY, DAY, TZ);
    await tauri.applyTravelEstimates([], true, 6);
    await tauri.applyTravelEstimates([]);
    expect(calls).toEqual([
      { cmd: 'tokizora_get_travel_state', args: undefined },
      {
        cmd: 'tokizora_plan_travel_requests',
        args: { startDate: DAY, endDate: DAY, viewTz: TZ, nowMs: 5 },
      },
      {
        cmd: 'tokizora_plan_travel_requests',
        args: { startDate: DAY, endDate: DAY, viewTz: TZ, nowMs: null },
      },
      {
        cmd: 'tokizora_apply_travel_estimates',
        args: { estimates: [], recordHistory: true, nowMs: 6 },
      },
      {
        cmd: 'tokizora_apply_travel_estimates',
        args: { estimates: [], recordHistory: false, nowMs: null },
      },
    ]);
  });

  it('produces identical results for the same journey', async () => {
    const wasmSide = await wasmTransport();
    const wasmOut = await scenario(toAsyncTransport(wasmSide));

    const backend = await wasmTransport();
    const log: string[] = [];
    const tauri = new TauriCoreTransport({ invokeFn: backendInvoke(backend, log) });
    const tauriOut = await scenario(
      // `projectDay` / `pendingSyncCount` are routed too; everything goes through IPC names.
      tauri,
    );
    expect(tauriOut).toEqual(wasmOut);
    expect(log).toContain('tokizora_plan_travel_requests');
    expect(log).toContain('tokizora_apply_travel_estimates');
    expect(log).toContain('tokizora_get_travel_state');
  });

  it('surfaces core errors with .kind through the Tauri transport', async () => {
    const backend = await wasmTransport();
    const tauri = new TauriCoreTransport({
      invokeFn: (async (cmd: string, a?: Record<string, unknown>) => {
        if (cmd !== 'tokizora_apply_travel_estimates') throw new Error(cmd);
        try {
          return backend.applyTravelEstimates(a!.estimates as TravelEstimate[], false);
        } catch (e) {
          throw { kind: (e as { kind: string }).kind, message: (e as Error).message };
        }
      }) as TauriInvokeFn,
    });
    await expect(
      tauri.applyTravelEstimates([
        { itemId: 'ghost', minutes: 1, provider: 'mock', originLabel: 'x', inputFingerprint: 'x', computedAtMs: 0 },
      ]),
    ).rejects.toMatchObject({ kind: 'itemNotFound' });
  });
});

describe('planTravelRequests forceItemId (both transports)', () => {
  it('Wasm: forces one fresh plan as reason stale; omitting it is unchanged', async () => {
    const t = await wasmTransport();
    t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 1100);
    const [req] = t.planTravelRequests(DAY, DAY, TZ, NOW);
    t.applyTravelEstimates([answer(req, 20)], false, NOW);
    expect(t.planTravelRequests(DAY, DAY, TZ, NOW)).toEqual([]);
    const forced = t.planTravelRequests(DAY, DAY, TZ, NOW, 'b');
    expect(forced).toHaveLength(1);
    expect(forced[0]).toMatchObject({ itemId: 'b', reason: 'stale', inputFingerprint: req.inputFingerprint });
    expect(t.planTravelRequests(DAY, DAY, TZ, NOW, 'a')).toEqual([]);
  });

  it('Tauri: sends forceItemId only when given (existing IPC args unchanged)', async () => {
    const calls: Array<Record<string, unknown> | undefined> = [];
    const tauri = new TauriCoreTransport({
      invokeFn: (async (_cmd: string, args?: Record<string, unknown>) => {
        calls.push(args);
        return [];
      }) as TauriInvokeFn,
    });
    await tauri.planTravelRequests(DAY, DAY, TZ, 5);
    await tauri.planTravelRequests(DAY, DAY, TZ, 5, 'b');
    expect(calls[0]).toEqual({ startDate: DAY, endDate: DAY, viewTz: TZ, nowMs: 5 });
    expect(calls[1]).toEqual({ startDate: DAY, endDate: DAY, viewTz: TZ, nowMs: 5, forceItemId: 'b' });
  });
});
