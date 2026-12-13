import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type CalendarItem,
  type TravelEstimate,
  type TravelMode,
  type TravelPlan,
  type TravelRequest,
  type TravelSettings,
} from '../bridge';
import {
  MockTravelProvider,
  TravelRunner,
  describeTravelEstimate,
  isAbortError,
  mockTravelMinutes,
  stableHash,
  type TravelRange,
  type TravelRunnerState,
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

/** Real WASM engine behind the same async transport shape the app (and desktop) uses. */
async function engine(settings: TravelSettings = SETTINGS, planIds = ['a', 'b']) {
  const wasm = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
    storage: createMemoryStorage(),
    seedItems: SEED,
    defaultPreferences: DEFAULT_PREFERENCES,
  });
  const t = toAsyncTransport(wasm);
  await t.applyCommand({ kind: 'setTravelSettings', settings }, 1000);
  for (const id of planIds) {
    await t.applyCommand({ kind: 'setTravelPlan', itemId: id, plan: PLAN }, 1100);
  }
  return t;
}

/** Manual clock + timers so backoff and intervals are deterministic. */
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
    /** Advances time, firing due timers in order. */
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

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function makeRunner(
  transport: AsyncCoreBridgeTransport,
  provider: TravelTimeProvider,
  clock = fakeClock(),
  extra: Partial<ConstructorParameters<typeof TravelRunner>[0]> = {},
) {
  const states: TravelRunnerState[] = [];
  const applied: Array<{ accepted: string[]; recordHistory: boolean }> = [];
  const runner = new TravelRunner({
    transport,
    provider,
    getRange: () => RANGE,
    now: clock.now,
    timers: clock.timers,
    onState: (s) => states.push(s),
    onApplied: (r, info) =>
      applied.push({ accepted: r.accepted, recordHistory: info.recordHistory }),
    ...extra,
  });
  return { runner, states, applied, clock };
}

function spyApply(t: AsyncCoreBridgeTransport) {
  const calls: Array<{ estimates: TravelEstimate[]; recordHistory?: boolean }> = [];
  const original = t.applyTravelEstimates.bind(t);
  t.applyTravelEstimates = async (estimates, recordHistory, nowMs) => {
    calls.push({ estimates, recordHistory });
    return original(estimates, recordHistory, nowMs);
  };
  return calls;
}

describe('MockTravelProvider', () => {
  const MODES: TravelMode[] = ['walking', 'transit', 'cycling', 'driving'];

  it('is deterministic and uses a stable hash', () => {
    expect(stableHash('abc')).toBe(stableHash('abc'));
    expect(stableHash('abc')).not.toBe(stableHash('abd'));
    expect(mockTravelMinutes('Home', 'Office', 'transit')).toBe(
      mockTravelMinutes('Home', 'Office', 'transit'),
    );
    expect(mockTravelMinutes(' Home', 'Office ', 'transit')).toBe(
      mockTravelMinutes('Home', 'Office', 'transit'),
    );
  });

  it('orders modes walking > transit > cycling > driving for every pair, within 1..1440', () => {
    for (let i = 0; i < 400; i += 1) {
      const [w, t, c, d] = MODES.map((m) => mockTravelMinutes(`origin ${i}`, `dest ${i * 7}`, m));
      expect(w).toBeGreaterThan(t);
      expect(t).toBeGreaterThan(c);
      expect(c).toBeGreaterThan(d);
      expect(d).toBeGreaterThanOrEqual(1);
      expect(w).toBeLessThanOrEqual(1440);
    }
  });

  it('never ties adjacent modes, including the smallest distance (driving vs cycling regression)', () => {
    let sawSmallest = false;
    for (let i = 0; i < 5000; i += 1) {
      const origin = `o${i}`;
      const dest = `d${(i * 31) % 997}`;
      const m = MODES.map((mode) => mockTravelMinutes(origin, dest, mode));
      if (m[3] <= 5) sawSmallest = true;
      expect(m[0]).toBeGreaterThan(m[1]);
      expect(m[1]).toBeGreaterThan(m[2]);
      expect(m[2]).toBeGreaterThan(m[3]);
    }
    expect(sawSmallest).toBe(true);
  });

  it('answers every originated request, skips null origins, and never touches the network', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('network is forbidden');
    }) as typeof fetch;
    try {
      const provider = new MockTravelProvider({ now: () => 42 });
      const req = (itemId: string, originAddress: string | null): TravelRequest => ({
        itemId,
        destination: 'Cafe',
        originAddress,
        originLabel: 'From home',
        mode: 'walking',
        arriveByUtc: '2026-04-10T19:00:00Z',
        inputFingerprint: `fp-${itemId}`,
        reason: 'missing',
      });
      const out = await provider.estimate([req('x', 'Home'), req('y', null)]);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        itemId: 'x',
        provider: 'mock',
        computedAtMs: 42,
        inputFingerprint: 'fp-x',
        minutes: mockTravelMinutes('Home', 'Cafe', 'walking'),
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('simulates latency and aborts promptly', async () => {
    const clock = fakeClock();
    const provider = new MockTravelProvider({
      latencyMs: 1000,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const ctl = new AbortController();
    const p = provider.estimate([], ctl.signal);
    const caught = p.catch((e) => e);
    ctl.abort();
    expect(isAbortError(await caught)).toBe(true);
    expect(clock.pendingCount()).toBe(0);
    await expect(provider.estimate([], ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('describeTravelEstimate', () => {
  it('formats the Inspector line, flagging demo and stale data', () => {
    const auto = { minutes: 24, provider: 'mock', originLabel: 'From Hoshizora Design Review', stale: false };
    expect(describeTravelEstimate(auto, 'transit')).toBe(
      '~24 min by transit · From Hoshizora Design Review · estimated (demo)',
    );
    expect(describeTravelEstimate({ ...auto, provider: 'google_routes', stale: true }, 'walking')).toBe(
      '~24 min on foot · From Hoshizora Design Review · estimated · out of date',
    );
  });
});

describe('TravelRunner against the real WASM engine', () => {
  it('plans, batches to the provider once, applies, and the projection shows the estimate', async () => {
    const t = await engine();
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner, applied } = makeRunner(t, provider);

    const summary = await runner.refreshNow();
    expect(summary).toMatchObject({ aborted: false, requested: 2, sentToProvider: 2, error: null });
    expect(summary.accepted.sort()).toEqual(['a', 'b']);
    expect(provider.calls).toHaveLength(1);
    expect(applied).toEqual([{ accepted: expect.any(Array), recordHistory: true }]);

    const day = await t.projectDay(DAY, TZ);
    const b = day.timedItems.find((i) => i.item.id === 'b')!;
    expect(b.travelAuto).toMatchObject({
      provider: 'mock',
      originLabel: 'From Design Review',
      stale: false,
      minutes: mockTravelMinutes('Office', 'Cafe', 'transit'),
    });
    expect(b.travelWing?.durationMin).toBe(b.travelAuto?.minutes);

    // Fresh estimates mean the next run asks for nothing.
    const again = await runner.requestRun('revision');
    expect(again).toMatchObject({ requested: 0, sentToProvider: 0 });
    expect(provider.calls).toHaveLength(1);
    runner.stop();
  });

  it('background runs apply with recordHistory:false, user Refresh with true', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const { runner } = makeRunner(t, new MockTravelProvider({ now: () => NOW }));

    await runner.requestRun('load');
    expect(calls).toHaveLength(1);
    expect(calls[0].recordHistory).toBe(false);
    // Background apply left Undo history alone: Undo reverts the last plan command, not the estimate.
    const undone = await t.undo(2000);
    expect(undone?.undoLabel).not.toBe('Refresh travel times');
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    await t.redo(2100);

    // Refresh after changing mode: one undoable step.
    await t.applyCommand(
      { kind: 'setTravelPlan', itemId: 'b', plan: { ...PLAN, mode: 'walking' } },
      2200,
    );
    const user = await runner.refreshNow();
    expect(user.accepted).toContain('b');
    expect(calls[calls.length - 1].recordHistory).toBe(true);
    const undoRefresh = await t.undo(2300);
    expect(undoRefresh?.undoLabel).toBe('Refresh travel times');
    runner.stop();
  });

  it('with no home address, no-origin requests are dropped and surfaced as a hint', async () => {
    const t = await engine({ ...SETTINGS, homeAddress: null });
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(t, provider);

    const summary = await runner.refreshNow();
    // 'a' has no origin (no home, nothing earlier); 'b' starts from a's location.
    expect(runner.getState().noOriginItemIds).toEqual(['a']);
    expect(summary).toMatchObject({ requested: 2, sentToProvider: 1 });
    expect(provider.calls[0].map((r) => r.itemId)).toEqual(['b']);
    expect(provider.calls[0].every((r) => r.originAddress !== null)).toBe(true);

    // Adding a home address clears the hint on the next run.
    await t.applyCommand(
      { kind: 'setTravelSettings', settings: { ...SETTINGS, homeAddress: '1 Home St' } },
      3000,
    );
    await runner.refreshNow();
    expect(runner.getState().noOriginItemIds).toEqual([]);
    runner.stop();
  });

  it('recovers when an item is deleted mid-flight: re-plans and retries once, keeping the rest', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const inner = new MockTravelProvider({ now: () => NOW });
    const deleting: TravelTimeProvider = {
      id: 'mock',
      async estimate(requests, signal) {
        const answers = await inner.estimate(requests, signal);
        await t.applyCommand({ kind: 'deleteItem', itemId: 'b' }, 4000); // user deletes mid-flight
        return answers;
      },
    };
    const { runner } = makeRunner(t, deleting);

    const summary = await runner.refreshNow();
    expect(summary.error).toBeNull();
    expect(summary.accepted).toEqual(['a']);
    expect(calls).toHaveLength(2); // first batch failed with ItemNotFound, retry succeeded
    expect(calls[0].estimates.map((e) => e.itemId).sort()).toEqual(['a', 'b']);
    expect(calls[1].estimates.map((e) => e.itemId)).toEqual(['a']);
    const plans = (await t.getTravelState()).plans;
    expect(plans.a.estimate).toBeTruthy();
    expect(plans.b).toBeUndefined();
    expect(runner.getState()).toMatchObject({ error: null, stale: false });
    runner.stop();
  });

  it('a second ItemNotFound is an error (backoff), not an endless loop', async () => {
    const t = await engine();
    let applyCalls = 0;
    t.applyTravelEstimates = async () => {
      applyCalls += 1;
      throw { kind: 'itemNotFound', message: 'item a not found' };
    };
    const { runner } = makeRunner(t, new MockTravelProvider({ now: () => NOW }));
    const summary = await runner.refreshNow();
    expect(summary.error).toContain('not found');
    expect(applyCalls).toBe(2);
    expect(runner.getState().stale).toBe(true);
    runner.stop();
  });

  it('provider errors keep the previous estimate, mark stale, then retry with backoff', async () => {
    const t = await engine();
    const clock = fakeClock();
    const good = new MockTravelProvider({ now: clock.now });
    let failing = false;
    let attempts = 0;
    const flaky: TravelTimeProvider = {
      id: 'mock',
      async estimate(requests, signal) {
        if (failing) {
          attempts += 1;
          throw new Error('provider down');
        }
        return good.estimate(requests, signal);
      },
    };
    const { runner } = makeRunner(t, flaky, clock, { backoffBaseMs: 1000, backoffMaxMs: 4000 });
    await runner.refreshNow();
    const before = (await t.getTravelState()).plans.b.estimate;
    expect(before).toBeTruthy();

    // Move the event so a new request is needed, then fail.
    await t.applyCommand(
      { kind: 'setTravelPlan', itemId: 'b', plan: { ...PLAN, mode: 'cycling', estimate: before } },
      5000,
    );
    failing = true;
    const failed = await runner.requestRun('revision');
    expect(failed.error).toBe('provider down');
    expect(runner.getState()).toMatchObject({ stale: true, error: 'provider down', consecutiveFailures: 1 });
    expect(runner.getState().retryAtMs).toBe(clock.now() + 1000);
    // The UI still projects the previous estimate (never blocked, never cleared).
    const day = await t.projectDay(DAY, TZ);
    expect(day.timedItems.find((i) => i.item.id === 'b')?.travelAuto?.minutes).toBe(before!.minutes);

    await clock.advance(999);
    expect(attempts).toBe(1);
    await clock.advance(1); // first retry fails -> delay doubles
    expect(attempts).toBe(2);
    expect(runner.getState()).toMatchObject({ consecutiveFailures: 2 });
    expect(runner.getState().retryAtMs).toBe(clock.now() + 2000);
    await clock.advance(2000);
    expect(attempts).toBe(3);
    expect(runner.getState().retryAtMs).toBe(clock.now() + 4000); // capped at backoffMax

    failing = false;
    await clock.advance(4000);
    expect(runner.getState()).toMatchObject({ stale: false, error: null, consecutiveFailures: 0, retryAtMs: null });
    expect((await t.getTravelState()).plans.b.estimate?.minutes).toBe(mockTravelMinutes('Office', 'Cafe', 'cycling'));
    runner.stop();
  });

  it('a view change aborts the in-flight lookup and its answers are never applied', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const clock = fakeClock();
    const signals: AbortSignal[] = [];
    const slow = new MockTravelProvider({
      latencyMs: 500,
      now: clock.now,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const tracking: TravelTimeProvider = {
      id: 'mock',
      estimate(requests, signal) {
        if (signal) signals.push(signal);
        return slow.estimate(requests, signal);
      },
    };
    const { runner } = makeRunner(t, tracking, clock);

    const first = runner.requestRun('load');
    await flush();
    expect(signals).toHaveLength(1);
    const second = runner.requestRun('view');
    expect(signals[0].aborted).toBe(true);
    expect(await first).toMatchObject({ aborted: true, accepted: [] });
    await flush();
    await clock.advance(500);
    expect(await second).toMatchObject({ aborted: false });
    expect(calls).toHaveLength(1); // only the second run applied
    expect(signals[1].aborted).toBe(false);

    // stop() (unmount) aborts too.
    await t.applyCommand({ kind: 'setTravelPlan', itemId: 'a', plan: { ...PLAN, mode: 'walking' } }, 6000);
    const third = runner.requestRun('revision');
    await flush();
    runner.stop();
    expect(signals[2].aborted).toBe(true);
    expect(await third).toMatchObject({ aborted: true });
    expect(calls).toHaveLength(1);
  });

  it('background runs queue behind an in-flight user Refresh instead of cancelling it', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const clock = fakeClock();
    const slow = new MockTravelProvider({
      latencyMs: 300,
      now: clock.now,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const { runner } = makeRunner(t, slow, clock);
    const user = runner.refreshNow();
    await flush();
    void runner.requestRun('revision'); // queued, not aborting
    await clock.advance(300);
    expect((await user).aborted).toBe(false);
    expect(calls[0].recordHistory).toBe(true);
    await flush();
    runner.stop();
  });

  it('a view change that supersedes a user run keeps it undoable', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const clock = fakeClock();
    const slow = new MockTravelProvider({
      latencyMs: 300,
      now: clock.now,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const { runner } = makeRunner(t, slow, clock);
    void runner.refreshNow();
    await flush();
    const next = runner.requestRun('view');
    await flush();
    await clock.advance(300);
    await next;
    expect(calls).toHaveLength(1);
    expect(calls[0].recordHistory).toBe(true);
    runner.stop();
  });

  it('start() runs on load, repeats every interval only while visible, and notifyVisible catches up', async () => {
    const t = await engine();
    const clock = fakeClock();
    const provider = new MockTravelProvider({ now: clock.now });
    let visible = true;
    const { runner } = makeRunner(t, provider, clock, {
      intervalMs: 10 * 60_000,
      isVisible: () => visible,
    });
    const plans: number[] = [];
    const original = t.planTravelRequests.bind(t);
    t.planTravelRequests = async (...args) => {
      plans.push(clock.now());
      return original(...args);
    };

    runner.start();
    await flush();
    expect(plans).toHaveLength(1);
    await clock.advance(10 * 60_000);
    await flush();
    expect(plans).toHaveLength(2);

    visible = false;
    await clock.advance(10 * 60_000);
    expect(plans).toHaveLength(2); // hidden: skipped
    visible = true;
    runner.notifyVisible(); // interval elapsed while hidden: catch up now
    await flush();
    expect(plans).toHaveLength(3);
    runner.stop();
    await clock.advance(60 * 60_000);
    expect(plans).toHaveLength(3);
  });
});

describe('TravelRunner Refresh (force) and Undo', () => {
  it('Refresh re-requests only the forced plan even while fresh, as one undoable step; Undo sticks', async () => {
    const t = await engine();
    const calls = spyApply(t);
    const provider = new MockTravelProvider({ now: () => NOW });
    let bump = 0; // live traffic changed: the refreshed answer differs from the first
    const traffic: TravelTimeProvider = {
      id: 'mock',
      estimate: async (r, sig) =>
        (await provider.estimate(r, sig)).map((e) => ({ ...e, minutes: e.minutes + bump })),
    };
    const { runner } = makeRunner(t, traffic);
    await runner.requestRun('load');
    const before = (await t.getTravelState()).plans.b.estimate!;
    provider.calls.length = 0;
    bump = 7;

    // Fresh: a normal run asks for nothing; a forced run asks for exactly one plan key.
    expect(await runner.requestRun('revision')).toMatchObject({ requested: 0 });
    const forced = await runner.refreshNow({ forceItemId: 'b' });
    expect(forced).toMatchObject({ requested: 1, sentToProvider: 1, accepted: ['b'] });
    expect(provider.calls[0].map((r) => r.itemId)).toEqual(['b']);
    expect(provider.calls[0][0].reason).toBe('stale');
    expect(calls[calls.length - 1].recordHistory).toBe(true);

    // Undo drops only the refresh and restores the earlier, still fresh estimate...
    const undone = await t.undo(7000);
    expect(undone?.undoLabel).toBe('Refresh travel times');
    expect((await t.getTravelState()).plans.b.estimate).toEqual(before);
    // ...and the next background plan does not fetch it again.
    provider.calls.length = 0;
    expect(await runner.requestRun('revision')).toMatchObject({ requested: 0, sentToProvider: 0 });
    expect(provider.calls).toHaveLength(0);
    runner.stop();
  });

  it('enabling travel and plan changes need no history of their own: background runs never add Undo steps', async () => {
    const t = await engine();
    const { runner } = makeRunner(t, new MockTravelProvider({ now: () => NOW }));
    await runner.requestRun('load');
    // One Undo removes the last user step (the plan) outright; no estimate-only step sits above it.
    const undone = await t.undo(8000);
    expect(undone?.undoLabel).not.toBe('Refresh travel times');
    expect((await t.getTravelState()).plans.b).toBeUndefined();
    runner.stop();
  });
});

describe('TravelRunner after Undo/Redo (history runs)', () => {
  it('Undo of an event move still re-plans: the changed fingerprint is fetched, not left out of date', async () => {
    const t = await engine();
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(t, provider);
    await runner.requestRun('load');
    await t.applyCommand({ kind: 'bulkShift', itemIds: ['b'], deltaMin: 30 }, 3000);
    await runner.requestRun('revision');
    const shifted = (await t.getTravelState()).plans.b.estimate!.inputFingerprint;
    await t.undo(3100); // the event goes back; the stored estimate is for the shifted time
    provider.calls.length = 0;

    const summary = await runner.requestRun('history');
    expect(summary).toMatchObject({ requested: 1, accepted: ['b'] });
    expect(provider.calls[0][0].reason).toBe('inputsChanged');
    expect((await t.getTravelState()).plans.b.estimate!.inputFingerprint).not.toBe(shifted);
    runner.stop();
  });

  it('Redo of an enable (plan restored without an estimate) is filled in by a history run', async () => {
    const t = await engine(SETTINGS, ['a']);
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(t, provider);
    await t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: PLAN }, 3000);
    await runner.requestRun('load');
    expect((await t.getTravelState()).plans.b.estimate).toBeTruthy();
    await t.undo(3100); // removes the plan for b
    await t.redo(3200); // brings the plan back with NO estimate
    expect((await t.getTravelState()).plans.b.estimate).toBeFalsy();

    const summary = await runner.requestRun('history');
    expect(summary.accepted).toEqual(['b']);
    expect((await t.getTravelState()).plans.b.estimate).toBeTruthy();
    runner.stop();
  });

  it('a history run does not overwrite a restored estimate whose only reason is stale (Undo of Refresh sticks)', async () => {
    const t = await engine();
    const clock = fakeClock();
    const provider = new MockTravelProvider({ now: clock.now });
    const { runner } = makeRunner(t, provider, clock);
    await runner.requestRun('load');
    const before = (await t.getTravelState()).plans.b.estimate!;
    await clock.advance(25 * 3_600_000); // the first estimate is now older than 24 h
    const refreshed = await runner.refreshNow({ forceItemId: 'b' });
    expect(refreshed.accepted).toContain('b');
    expect((await t.undo(9000))?.undoLabel).toBe('Refresh travel times');
    expect((await t.getTravelState()).plans.b.estimate).toEqual(before);
    provider.calls.length = 0;

    const history = await runner.requestRun('history');
    expect(history).toMatchObject({ requested: 0, sentToProvider: 0 });
    expect((await t.getTravelState()).plans.b.estimate).toEqual(before);
    // The same state under an ordinary revision run is stale and would be re-fetched.
    const normal = await runner.requestRun('revision');
    expect(normal.requested).toBeGreaterThan(0);
    runner.stop();
  });

  it('the history reason survives being queued behind an in-flight run', async () => {
    const stale: TravelRequest = {
      itemId: 'x',
      destination: 'Cafe',
      originAddress: 'Home',
      originLabel: 'From home',
      mode: 'transit',
      arriveByUtc: '2026-04-10T19:00:00Z',
      inputFingerprint: 'fp',
      reason: 'stale',
    };
    const transport = {
      planTravelRequests: async () => [stale],
      applyTravelEstimates: async (estimates: TravelEstimate[]) => ({
        accepted: estimates.map((e) => e.itemId),
        rejected: [],
        mutation: {} as never,
      }),
    } as unknown as AsyncCoreBridgeTransport;
    for (const [queuedReason, expectedCalls] of [
      ['history', 1],
      ['revision', 2],
    ] as const) {
      const clock = fakeClock();
      const slow = new MockTravelProvider({
        latencyMs: 100,
        now: clock.now,
        setTimer: clock.timers.setTimeout,
        clearTimer: clock.timers.clearTimeout,
      });
      const { runner } = makeRunner(transport, slow, clock);
      const first = runner.refreshNow();
      await flush();
      void runner.requestRun(queuedReason);
      await clock.advance(100);
      await first;
      await flush();
      await clock.advance(100);
      await flush();
      expect(slow.calls).toHaveLength(expectedCalls);
      runner.stop();
    }
  });

  it('a user Refresh superseded by a view change still forces the fresh estimate', async () => {
    const t = await engine();
    const clock = fakeClock();
    const slow = new MockTravelProvider({
      latencyMs: 300,
      now: clock.now,
      setTimer: clock.timers.setTimeout,
      clearTimer: clock.timers.clearTimeout,
    });
    const { runner, applied } = makeRunner(t, slow, clock);
    const load = runner.requestRun('load');
    await flush();
    await clock.advance(300);
    await load;
    slow.calls.length = 0;
    applied.length = 0;

    void runner.refreshNow({ forceItemId: 'b' });
    await flush();
    const next = runner.requestRun('view');
    await flush();
    await clock.advance(300);
    const summary = await next;
    expect(summary).toMatchObject({ requested: 1, accepted: ['b'] });
    expect(slow.calls.at(-1)?.[0]).toMatchObject({ itemId: 'b', reason: 'stale' });
    expect(applied.at(-1)?.recordHistory).toBe(true);
    runner.stop();
  });
});

describe('TravelRunner dedupe (stubbed transport)', () => {
  it('sends one provider request per fingerprint and fans answers back out to every item', async () => {
    const mk = (itemId: string, fp: string): TravelRequest => ({
      itemId,
      destination: 'Cafe',
      originAddress: 'Home',
      originLabel: `From home (${itemId})`,
      mode: 'transit',
      arriveByUtc: '2026-04-10T19:00:00Z',
      inputFingerprint: fp,
      reason: 'missing',
    });
    const applied: TravelEstimate[][] = [];
    const transport = {
      planTravelRequests: async () => [mk('x', 'same'), mk('y', 'same'), mk('z', 'other')],
      applyTravelEstimates: async (estimates: TravelEstimate[]) => {
        applied.push(estimates);
        return { accepted: estimates.map((e) => e.itemId), rejected: [], mutation: {} as never };
      },
    } as unknown as AsyncCoreBridgeTransport;
    const provider = new MockTravelProvider({ now: () => NOW });
    const { runner } = makeRunner(transport, provider);
    const summary = await runner.refreshNow();
    expect(summary.sentToProvider).toBe(2);
    expect(provider.calls[0].map((r) => r.inputFingerprint)).toEqual(['same', 'other']);
    expect(applied[0].map((e) => e.itemId)).toEqual(['x', 'y', 'z']);
    expect(applied[0][1]).toMatchObject({ itemId: 'y', originLabel: 'From home (y)', inputFingerprint: 'same' });
    expect(applied[0][0].minutes).toBe(applied[0][1].minutes);
    runner.stop();
  });
});
