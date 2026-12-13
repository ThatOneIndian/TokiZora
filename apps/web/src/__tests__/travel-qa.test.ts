import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  SNAPSHOT_STORAGE_KEY,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  type CalendarItem,
  type TravelEstimate,
} from '../bridge';
import { MONDAY_24H } from './fixtures/locale';

beforeAll(async () => {
  await initWasm({
    wasmBytes: readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm')),
  });
});

const TZ = 'America/Los_Angeles';
const DAY = '2026-04-10';
const NOW = 1_775_736_000_000;

function fixed(id: string, title: string, location: string, start: string, end: string, cal = 'local'): CalendarItem {
  return {
    id, calendarId: cal, externalId: null, icalUid: null, kind: 'event', title, notes: '', location,
    timeMode: { kind: 'fixedUtc', startUtc: start, endUtc: end },
    buffers: { prepMin: 0, travelMin: 10, recoveryMin: 0 },
    rrule: null, recurrenceMasterId: null, originalStartUtc: null, isCancelled: false,
    isCompleted: false, checklist: [], colorHex: null, syncState: 'clean',
  };
}
const SEED = [
  fixed('a', 'Review', 'Office', '2026-04-10T16:00:00Z', '2026-04-10T17:00:00Z'),
  fixed('b', 'Lunch', 'Cafe', '2026-04-10T19:00:00Z', '2026-04-10T20:00:00Z'),
];
const SETTINGS = { enabled: true, defaultMode: 'driving' as const, homeAddress: 'Home', workAddress: null };
const ans = (r: { itemId: string; originLabel: string; inputFingerprint: string }, minutes: number): TravelEstimate => ({
  itemId: r.itemId, minutes, provider: 'mock', originLabel: r.originLabel,
  inputFingerprint: r.inputFingerprint, computedAtMs: NOW,
});
const create = (storage = createMemoryStorage(), seedItems: CalendarItem[] | undefined = SEED) =>
  WasmCoreTransport.create({ readLocale: MONDAY_24H, storage, seedItems, defaultPreferences: DEFAULT_PREFERENCES });

describe('travel QA (real WASM)', () => {
  it('a stored snapshot with damaged travel fields still loads the calendar', async () => {
    const storage = createMemoryStorage();
    const t = await create(storage);
    const snap = JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!);
    snap.travelSettings = 'garbage';
    snap.travelPlans = { b: { mode: 'teleport' }, ghost: { mode: 'walking' } };
    storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snap));
    t.dispose();
    const re = await create(storage, undefined);
    expect(re.listItems().map((i) => i.id).sort()).toEqual(['a', 'b']);
    expect(re.getTravelState().plans).toEqual({});
    expect(re.getTravelState().settings.enabled).toBe(false);
  });

  it('rapid repeated applies and out-of-order answers behave deterministically', async () => {
    const t = await create();
    t.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    t.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: { mode: 'driving', origin: { kind: 'home' } } }, 1001);
    const [req] = t.planTravelRequests(DAY, DAY, TZ, NOW);
    for (let i = 0; i < 50; i++) {
      expect(t.applyTravelEstimates([ans(req, i)], false, NOW).accepted).toEqual(['b']);
    }
    expect(t.getTravelState().plans.b.estimate?.minutes).toBe(49);
    // Item moved while the lookup was in flight -> late answer rejected, not applied.
    t.applyCommand({ kind: 'bulkShift', itemIds: ['b'], deltaMin: 15 }, 2000);
    t.planTravelRequests(DAY, DAY, TZ, NOW);
    const late = t.applyTravelEstimates([ans(req, 1)], false, NOW);
    expect(late.rejected).toEqual(['b']);
    expect(t.getTravelState().plans.b.estimate?.minutes).toBe(49);
    // Hostile inputs surface as errors with a kind, not crashes.
    expect(() => t.applyTravelEstimates('nope' as never, false, NOW)).toThrow();
    expect(() => t.applyTravelEstimates([{ ...ans(req, 1), minutes: -5 }], false, NOW)).toThrow();
    expect(() => t.applyTravelEstimates([{ ...ans(req, 1), itemId: 'ghost' }], false, NOW)).toThrow();
    expect(() => t.planTravelRequests('bad', DAY, TZ, NOW)).toThrow();
    expect(() => t.planTravelRequests(DAY, DAY, 'Mars/Olympus', NOW)).toThrow();
    expect(t.getTravelState().plans.b.estimate?.minutes).toBe(49);
  });

  it('travel commands never enqueue pending sync, even on a read-only free_busy layer', async () => {
    const storage = createMemoryStorage();
    const t = await create(storage);
    const snap = JSON.parse(storage.getItem(SNAPSHOT_STORAGE_KEY)!);
    snap.layers = [{
      id: 'fb', name: 'Spouse', colorHex: null, subscription: { showOnHome: true, colorOverride: null, muted: false },
      sharing: { ownerId: 'o', ownerDisplayName: 'O', myRole: 'free_busy', members: [], remoteId: null },
    }];
    snap.items.push(fixed('s', 'SECRET-TITLE', 'SECRET-PLACE', '2026-04-10T15:00:00Z', '2026-04-10T15:30:00Z', 'fb'));
    storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snap));
    t.dispose();
    const re = await create(storage, undefined);
    const before = re.pendingSyncCount();
    re.applyCommand({ kind: 'setTravelSettings', settings: SETTINGS }, 1000);
    re.applyCommand({ kind: 'setTravelPlan', itemId: 'b', plan: { mode: 'driving', origin: { kind: 'auto' } } }, 1001);
    re.applyCommand({ kind: 'setTravelPlan', itemId: 's', plan: { mode: 'driving', origin: { kind: 'auto' } } }, 1002);
    const reqs = re.planTravelRequests(DAY, DAY, TZ, NOW);
    expect(JSON.stringify(reqs)).not.toContain('SECRET');
    expect(reqs.map((r) => r.itemId)).toEqual(['b']);
    re.applyTravelEstimates(reqs.map((r) => ans(r, 12)), true, NOW);
    re.undo(1100);
    expect(re.pendingSyncCount()).toBe(before);
    expect(JSON.stringify(re.projectDay(DAY, TZ))).not.toContain('SECRET');
  });
});
