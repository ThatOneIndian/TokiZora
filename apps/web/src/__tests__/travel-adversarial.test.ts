import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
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
  type TravelRequest,
  type TravelSettings,
} from '../bridge';
import {
  MockTravelProvider,
  TravelRunner,
  type TravelRange,
  type TravelRunnerTimers,
  type TravelTimeProvider,
} from '../travel';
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
const RANGE: TravelRange = { startDate: DAY, endDate: DAY, viewTz: TZ };
const SETTINGS: TravelSettings = {
  enabled: true,
  defaultMode: 'transit',
  homeAddress: '1 Home St',
  workAddress: null,
};
const PLAN: TravelPlan = { mode: 'transit', origin: { kind: 'auto' } };

function fixed(
  id: string,
  title: string,
  location: string,
  start: string,
  end: string,
  calendarId = 'local',
): CalendarItem {
  return {
    id,
    calendarId,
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

const FREE_BUSY_LAYER = {
  id: 'fb',
  name: 'Spouse',
  colorHex: null,
  subscription: { showOnHome: true, colorOverride: null, muted: false },
  sharing: {
    ownerId: 'o',
    ownerDisplayName: 'O',
    myRole: 'free_busy',
    members: [],
    remoteId: null,
  },
};

const SEED = [
  fixed('a', 'Design Review', 'Office', '2026-04-10T16:00:00Z', '2026-04-10T17:00:00Z'),
  fixed('b', 'Lunch', 'Cafe', '2026-04-10T19:00:00Z', '2026-04-10T20:00:00Z'),
];

type Kind = 'wasm' | 'tauri';

interface Rig {
  t: AsyncCoreBridgeTransport;
  backend: WasmCoreTransport;
}

/** The same real WASM engine behind either the in-process shape or the desktop IPC shape. */
async function rig(
  kind: Kind,
  opts: { items?: CalendarItem[]; layers?: unknown[]; settings?: TravelSettings | null; plans?: string[] } = {},
): Promise<Rig> {
  const storage = createMemoryStorage();
  const seeded = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
    storage,
    seedItems: opts.items ?? SEED,
    defaultPreferences: DEFAULT_PREFERENCES,
  });
  if (opts.layers) {
    const snap = JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!);
    snap.layers = opts.layers;
    storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snap));
    seeded.dispose();
  }
  const backend = opts.layers
    ? await WasmCoreTransport.create({ readLocale: MONDAY_24H, storage, defaultPreferences: DEFAULT_PREFERENCES })
    : seeded;
  const t: AsyncCoreBridgeTransport =
    kind === 'wasm'
      ? toAsyncTransport(backend)
      : new TauriCoreTransport({ invokeFn: ipc(backend) });
  const settings = opts.settings === undefined ? SETTINGS : opts.settings;
  if (settings) {
    await t.applyCommand({ kind: 'setTravelSettings', settings }, 1000);
  }
  for (const id of opts.plans ?? ['a', 'b']) {
    await t.applyCommand({ kind: 'setTravelPlan', itemId: id, plan: PLAN }, 1100);
  }
  return { t, backend };
}

/** Routes the desktop `tokizora_*` IPC names to a real engine, errors as `{kind,message}`. */
function ipc(backend: WasmCoreTransport): TauriInvokeFn {
  const now = (a?: Record<string, unknown>) => (a?.nowMs as number | null) ?? undefined;
  return (async (cmd: string, a?: Record<string, unknown>) => {
    try {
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
            (a!.forceItemId as string | undefined) ?? undefined,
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
        case 'tokizora_can_undo':
          return backend.canUndo();
        case 'tokizora_can_redo':
          return backend.canRedo();
        case 'tokizora_pending_sync_count':
          return backend.pendingSyncCount();
        case 'tokizora_pending_sync_operations':
          return backend.pendingSyncOperations();
        default:
          throw new Error(`Unhandled mock command ${cmd}`);
      }
    } catch (e) {
      const err = e as { kind?: string; message?: string };
      if (err.kind) {
        throw { kind: err.kind, message: err.message ?? '' };
      }
      throw e;
    }
  }) as TauriInvokeFn;
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const flushMany = async (n = 5) => {
  for (let i = 0; i < n; i += 1) await flush();
};

function fakeClock(start = NOW) {
  let now = start;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: TravelRunnerTimers = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => {
      pending.delete(h as number);
    },
  };
  return {
    timers,
    now: () => now,
    pendingCount: () => pending.size,
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, t]) => t.at <= target)
          .sort((x, y) => x[1].at - y[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].fn();
        await flush();
      }
      now = target;
    },
  };
}

interface Gate {
  requests: TravelRequest[];
  signal?: AbortSignal;
  resolve: (answers: unknown) => void;
  reject: (err: unknown) => void;
}

/** A provider whose answers are released by hand, to place events precisely mid-flight. */
function gatedProvider() {
  const gates: Gate[] = [];
  const inner = new MockTravelProvider({ now: () => NOW });
  const provider: TravelTimeProvider & { gates: Gate[]; answer: (g: Gate) => Promise<TravelEstimate[]> } = {
    id: 'mock',
    gates,
    answer: (g) => inner.estimate(g.requests),
    estimate(requests, signal) {
      return new Promise<TravelEstimate[]>((resolve, reject) => {
        const gate: Gate = {
          requests,
          signal,
          resolve: resolve as (a: unknown) => void,
          reject,
        };
        signal?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
        gates.push(gate);
      });
    },
  };
  return provider;
}

function makeRunner(
  t: AsyncCoreBridgeTransport,
  provider: TravelTimeProvider,
  clock = fakeClock(),
) {
  const applied: Array<{ accepted: string[]; recordHistory: boolean }> = [];
  const runner = new TravelRunner({
    transport: t,
    provider,
    getRange: () => RANGE,
    now: clock.now,
    timers: clock.timers,
    onApplied: (r, info) =>
      applied.push({ accepted: r.accepted, recordHistory: info.recordHistory }),
  });
  return { runner, applied, clock };
}

async function syncState(t: AsyncCoreBridgeTransport) {
  return JSON.stringify([await t.pendingSyncCount(), await t.pendingSyncOperations()]);
}

describe.each<Kind>(['wasm', 'tauri'])('travel adversarial (%s transport, real engine)', (kind) => {
  it('privacy: no provider request ever carries free_busy titles or locations', async () => {
    const items = [
      // Plan stored on a busy item, plus a busy item ending exactly when "Lunch" starts.
      fixed('s1', 'SECRET-TITLE-1', 'SECRET-PLACE-1', '2026-04-10T15:00:00Z', '2026-04-10T15:30:00Z', 'fb'),
      fixed('s2', 'SECRET-TITLE-2', 'SECRET-PLACE-2', '2026-04-10T18:30:00Z', '2026-04-10T19:00:00Z', 'fb'),
      fixed('b', 'Lunch', 'Cafe', '2026-04-10T19:00:00Z', '2026-04-10T20:00:00Z'),
    ];
    const { t, backend } = await rig(kind, {
      items,
      layers: [FREE_BUSY_LAYER],
      plans: ['b', 's1', 's2'],
    });
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(t, provider);
    await runner.requestRun('load');
    await runner.refreshNow();
    await runner.refreshNow({ forceItemId: 'b' });
    await runner.refreshNow({ forceItemId: 's1' });
    await runner.refreshNow({ forceItemId: 's2' });
    const sent = JSON.stringify(provider.calls);
    expect(provider.calls.length).toBeGreaterThan(0);
    expect(sent).not.toContain('SECRET');
    const all = provider.calls.flat();
    expect(all.every((r) => r.itemId === 'b')).toBe(true);
    // Auto origin skips the (location-less) busy block and falls back to home.
    expect(all[0].originAddress).toBe('1 Home St');
    const projected = JSON.stringify(await t.projectDay(DAY, TZ));
    expect(projected).not.toContain('SECRET');
    expect(JSON.stringify(backend.getTravelState())).not.toContain('SECRET');
    runner.stop();
  });

  it('sync: enable, configure, background apply, Refresh, undo and redo never queue provider sync', async () => {
    const { t } = await rig(kind, { settings: null, plans: [] });
    const baseline = await syncState(t);
    const provider = new MockTravelProvider({ now: () => NOW });
    const clock = fakeClock();
    const { runner } = makeRunner(t, provider, clock);
    const check = async (step: string) => expect(await syncState(t), step).toBe(baseline);

    await t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 2000);
    await check('enable');
    await t.applyCommand({ kind: 'setTravelSettings', settings: { ...SETTINGS, defaultMode: 'walking' } }, 2001);
    await t.applyCommand({ kind: 'setTravelSettings', settings: { ...SETTINGS, homeAddress: '2 New St' } }, 2002);
    await check('configure');
    await t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 2003);
    await check('plan');
    await runner.requestRun('load');
    await check('background apply');
    clock.advance(1);
    await runner.refreshNow({ forceItemId: 'b' });
    await check('refresh');
    for (let i = 0; i < 6; i += 1) {
      await t.undo(3000 + i);
      await check(`undo ${i}`);
    }
    for (let i = 0; i < 6; i += 1) {
      await t.redo(4000 + i);
      await check(`redo ${i}`);
    }
    await runner.requestRun('history');
    await check('history re-plan');
    runner.stop();
  });

  it('undo after enabling removes the plan and it stays removed, even when a slow lookup answers afterwards', async () => {
    const { t } = await rig(kind, { plans: [] });
    const provider = gatedProvider();
    const { runner, applied } = makeRunner(t, provider);
    await t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 2000); // "enable"
    const run = runner.requestRun('revision');
    await flushMany();
    expect(provider.gates).toHaveLength(1);

    await t.undo(2100); // the user undoes the enable while the lookup is in flight
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    provider.gates[0].resolve(await provider.answer(provider.gates[0]));
    const summary = await run;
    expect(summary.accepted).toEqual([]);
    expect(applied).toEqual([]);
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    // The late answer did not clobber Redo, and redo gives the (estimate-less) plan back.
    expect(await t.canRedo()).toBe(true);
    await t.redo(2200);
    expect((await t.getTravelState()).plans.b?.estimate).toBeUndefined();
    // Nothing changes it back by itself except an explicit re-plan.
    await flushMany();
    expect((await t.getTravelState()).plans.b?.estimate).toBeUndefined();
    runner.stop();
  });

  it('a user Refresh answered after Undo of the enable is rejected and does not break Redo', async () => {
    const { t } = await rig(kind, { plans: [] });
    const provider = gatedProvider();
    const { runner, applied } = makeRunner(t, provider);
    await t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 2000);
    const run = runner.refreshNow({ forceItemId: 'b' });
    await flushMany();
    await t.undo(2100);
    provider.gates[0].resolve(await provider.answer(provider.gates[0]));
    expect((await run).accepted).toEqual([]);
    expect(applied).toEqual([]);
    expect(await t.canRedo()).toBe(true);
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    runner.stop();
  });

  it('disabling the master switch mid-flight discards the answer', async () => {
    const { t } = await rig(kind);
    const provider = gatedProvider();
    const { runner } = makeRunner(t, provider);
    const run = runner.requestRun('load');
    await flushMany();
    await t.applyCommand({ kind: 'setTravelSettings', settings: { ...SETTINGS, enabled: false } }, 2000);
    provider.gates[0].resolve(await provider.answer(provider.gates[0]));
    expect((await run).accepted).toEqual([]);
    const state = await t.getTravelState();
    expect(state.plans.a.estimate).toBeUndefined();
    expect(state.plans.b.estimate).toBeUndefined();
    runner.stop();
  });

  it('an item deleted mid-flight drops only its own answer (error kind survives the transport)', async () => {
    const { t } = await rig(kind);
    const provider = gatedProvider();
    const { runner } = makeRunner(t, provider);
    const run = runner.refreshNow();
    await flushMany();
    await t.applyCommand({ kind: 'deleteItem', itemId: 'b' }, 2000);
    provider.gates[0].resolve(await provider.answer(provider.gates[0]));
    // After the first apply fails with ItemNotFound the runner re-plans and asks once more.
    await flushMany();
    for (const g of provider.gates.slice(1)) g.resolve(await provider.answer(g));
    const summary = await run;
    expect(summary.error).toBeNull();
    expect(summary.accepted).toEqual(['a']);
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    runner.stop();
  });

  it('unmount (stop) mid-flight aborts, applies nothing and leaves no timers', async () => {
    const { t } = await rig(kind);
    const provider = gatedProvider();
    const { runner, applied, clock } = makeRunner(t, provider);
    runner.start();
    await flushMany();
    expect(provider.gates).toHaveLength(1);
    runner.stop();
    expect(provider.gates[0].signal?.aborted).toBe(true);
    provider.gates[0].resolve(await provider.answer(provider.gates[0])); // too late
    await flushMany();
    expect(applied).toEqual([]);
    expect(clock.pendingCount()).toBe(0);
    expect((await t.getTravelState()).plans.b.estimate).toBeUndefined();
    // Requests after stop are inert.
    expect(await runner.requestRun('revision')).toMatchObject({ aborted: true });
    expect(await runner.refreshNow()).toMatchObject({ aborted: true });
  });

  it('rapid mode/origin toggling settles on an estimate matching the final plan', async () => {
    const { t } = await rig(kind, { plans: ['b'] });
    const clock = fakeClock();
    const provider = new MockTravelProvider({
      latencyMs: 50,
      now: clock.now,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const { runner } = makeRunner(t, provider, clock);
    const modes = ['walking', 'cycling', 'driving', 'transit'] as const;
    const origins = [{ kind: 'auto' }, { kind: 'home' }, { kind: 'custom', address: 'X Rd' }] as const;
    for (let i = 0; i < 24; i += 1) {
      await t.applyCommand(
        {
          kind: 'setTravelPlan',
          itemId: 'b',
          plan: { mode: modes[i % 4], origin: { ...origins[i % 3] } as never },
        },
        2000 + i,
      );
      void runner.requestRun(i % 5 === 0 ? 'view' : 'revision');
      await flush();
      if (i % 3 === 0) await clock.advance(20);
    }
    for (let i = 0; i < 6; i += 1) {
      await clock.advance(100);
      await flushMany(2);
    }
    expect(runner.getState()).toMatchObject({ status: 'idle', error: null });
    expect(await t.planTravelRequests(DAY, DAY, TZ, clock.now())).toEqual([]); // nothing left to ask
    const b = (await t.projectDay(DAY, TZ)).timedItems.find((i) => i.item.id === 'b')!;
    expect(b.travelAuto?.stale).toBe(false);
    runner.stop();
  });

  it('repeated Refresh clicks end as exactly one undoable step', async () => {
    const { t } = await rig(kind, { plans: ['b'] });
    let tick = 0;
    const clock = fakeClock();
    const inner = new MockTravelProvider({ now: () => NOW + 1000 * (tick += 1) });
    const { runner } = makeRunner(t, inner, clock);
    await runner.requestRun('load');
    const before = (await t.getTravelState()).plans.b.estimate;
    const runs = [1, 2, 3, 4, 5].map(() => runner.refreshNow({ forceItemId: 'b' }));
    await Promise.all(runs);
    const after = (await t.getTravelState()).plans.b.estimate;
    expect(after?.computedAtMs).not.toBe(before?.computedAtMs);
    const undone = await t.undo(9000);
    expect(undone?.undoLabel).toBe('Refresh travel times');
    expect((await t.getTravelState()).plans.b.estimate).toEqual(before);
    // The next undo is the earlier plan step, not another Refresh.
    const second = await t.undo(9001);
    expect(second?.undoLabel).not.toBe('Refresh travel times');
    runner.stop();
  });

  describe('hostile provider answers', () => {
    async function runWith(
      answerFor: (requests: TravelRequest[]) => unknown,
      opts: { reject?: unknown } = {},
    ) {
      const { t } = await rig(kind);
      const clock = fakeClock();
      const provider: TravelTimeProvider = {
        id: 'hostile',
        estimate: async (requests) => {
          if (opts.reject !== undefined) throw opts.reject;
          return answerFor(requests) as TravelEstimate[];
        },
      };
      const { runner, applied } = makeRunner(t, provider, clock);
      const summary = await runner.refreshNow();
      return { t, runner, summary, applied, clock };
    }
    const good = (r: TravelRequest, extra: Partial<TravelEstimate> = {}): TravelEstimate => ({
      itemId: r.itemId,
      minutes: 15,
      provider: 'hostile',
      originLabel: r.originLabel,
      inputFingerprint: r.inputFingerprint,
      computedAtMs: NOW,
      ...extra,
    });

    it('wrong fingerprints are ignored without storing anything', async () => {
      const { t, summary, runner } = await runWith((rs) => rs.map((r) => good(r, { inputFingerprint: 'nope' })));
      expect(summary.accepted).toEqual([]);
      expect((await t.getTravelState()).plans.b.estimate).toBeUndefined();
      runner.stop();
    });

    it('missing answers leave those items for the next run', async () => {
      const { t, summary, runner } = await runWith((rs) => [good(rs[0])]);
      expect(summary.error).toBeNull();
      expect(summary.accepted).toHaveLength(1);
      const plans = (await t.getTravelState()).plans;
      expect(Object.values(plans).filter((p) => p.estimate)).toHaveLength(1);
      runner.stop();
    });

    it('an empty or duplicate answer set is harmless', async () => {
      const empty = await runWith(() => []);
      expect(empty.summary).toMatchObject({ error: null, accepted: [] });
      empty.runner.stop();
      const dup = await runWith((rs) => [...rs, ...rs, ...rs].map((r, i) => good(r, { minutes: 10 + i })));
      expect(dup.summary.error).toBeNull();
      expect(dup.summary.accepted.sort()).toEqual(['a', 'b']);
      dup.runner.stop();
    });

    it('a NaN / negative / fractional answer does not poison valid answers in the same batch', async () => {
      for (const bad of [Number.NaN, -5, Number.POSITIVE_INFINITY, '12' as unknown as number]) {
        const { t, runner, summary } = await runWith((rs) =>
          rs.map((r) => (r.itemId === 'a' ? good(r, { minutes: bad }) : good(r, { minutes: 22 }))),
        );
        const plans = (await t.getTravelState()).plans;
        expect(plans.b.estimate?.minutes, `valid answer survives ${bad}`).toBe(22);
        expect(plans.a.estimate, `bad answer ${bad} is never stored`).toBeUndefined();
        // The runner stays alive and flags the bad answer for a gentle retry.
        expect(summary.error).not.toBeNull();
        expect(runner.getState().stale).toBe(true);
        runner.stop();
      }
    });

    it('a fractional answer is rounded, not rejected', async () => {
      const { t, runner } = await runWith((rs) => rs.map((r) => good(r, { minutes: 12.5 })));
      expect((await t.getTravelState()).plans.b.estimate?.minutes).toBe(13);
      runner.stop();
    });

    it('an absurdly large answer is clamped by the engine, not rejected', async () => {
      const { t, runner } = await runWith((rs) => rs.map((r) => good(r, { minutes: 9_999_999 })));
      expect((await t.getTravelState()).plans.b.estimate?.minutes).toBe(1440);
      runner.stop();
    });

    it('a non-array answer or a rejecting provider keeps the old state and backs off', async () => {
      for (const make of [
        () => runWith(() => 'nope'),
        () => runWith(() => null),
        () => runWith(() => [], { reject: new Error('boom') }),
        () => runWith(() => [], { reject: 'string failure' }),
        () => runWith(() => [], { reject: undefined as never }),
      ]) {
        const { t, runner, summary, clock } = await make();
        if (summary.error === null) {
          // `reject: undefined` means "do not reject"; the empty answer set is a clean no-op.
          expect(summary.accepted).toEqual([]);
        } else {
          expect(runner.getState()).toMatchObject({ stale: true, consecutiveFailures: 1 });
          expect(clock.pendingCount()).toBeGreaterThan(0); // one retry timer
        }
        expect((await t.getTravelState()).plans.b.estimate).toBeUndefined();
        runner.stop();
        expect(clock.pendingCount()).toBe(0);
      }
    });
  });

  it('a recurring series is planned once under its master id', async () => {
    const master: CalendarItem = {
      ...fixed('m', 'Standup', 'Studio', '2026-04-10T16:00:00Z', '2026-04-10T16:30:00Z'),
      rrule: 'FREQ=DAILY',
    };
    const { t } = await rig(kind, { items: [master], plans: ['m'] });
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(t, provider);
    const summary = await runner.refreshNow();
    expect(summary.accepted).toEqual(['m']);
    expect(provider.calls[0]).toHaveLength(1);
    expect(provider.calls[0][0].itemId).toBe('m');
    runner.stop();
  });
});

describe('TravelRunner history reason edge cases', () => {
  it('a plain run queued after a history run restores normal stale handling', async () => {
    const { t } = await rig('wasm');
    const provider = new MockTravelProvider({ now: () => NOW });
    const clock = fakeClock();
    const { runner } = makeRunner(t, provider, clock);
    await runner.requestRun('load');
    await clock.advance(25 * 3_600_000);
    expect((await runner.requestRun('history')).requested).toBe(0);
    expect((await runner.requestRun('revision')).requested).toBeGreaterThan(0);
    runner.stop();
  });
});

// Keep an unused-import guard honest: TravelRange is part of the public surface under test.
export type { TravelRange };
