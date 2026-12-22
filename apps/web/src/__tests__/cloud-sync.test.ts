import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WasmCoreTransport,
  createMemoryStorage,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type CalendarItem,
  type StorageAdapter,
} from '../bridge';
import { accountErrorText } from '../cloud/account';
import { SyncRunner, type SyncState } from '../cloud/syncRunner';
import { conflictLines } from '../utils/conflictText';
import { syncLine } from '../utils/syncText';
import { FakeCloud } from './fixtures/fakeCloud';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));

const NOW = Date.parse('2026-12-08T09:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

function event(id: string, title: string): CalendarItem {
  return {
    id,
    calendarId: 'local',
    externalId: null,
    icalUid: null,
    kind: 'event',
    title,
    notes: '',
    location: '',
    timeMode: { kind: 'fixedUtc', startUtc: '2026-12-10T10:00:00Z', endUtc: '2026-12-10T11:00:00Z' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'localOnly',
  };
}

class Device {
  readonly states: SyncState[] = [];
  conflicts: string[] = [];
  changed = 0;
  private runner: SyncRunner | null = null;

  private constructor(
    private readonly cloud: FakeCloud,
    readonly transport: AsyncCoreBridgeTransport,
  ) {}

  static async open(cloud: FakeCloud, storage: StorageAdapter = createMemoryStorage()): Promise<Device> {
    const transport = await WasmCoreTransport.create({ wasmBytes, storage, seedItems: [], readLocale: MONDAY_24H });
    return new Device(cloud, toAsyncTransport(transport));
  }

  async start(link = true): Promise<void> {
    if (link) {
      await this.transport.ask({ method: 'cloudLink', userId: 'user-1' }, Date.now());
    }
    this.runner = new SyncRunner({
      userId: 'user-1',
      server: this.cloud,
      ask: (request) => this.transport.ask(request, Date.now()),
      onState: (state) => this.states.push(state),
      onChanged: () => (this.changed += 1),
      onConflicts: (ids) => this.conflicts.push(...ids),
    });
    this.runner.start();
    await settle();
  }

  stop(): void {
    this.runner?.stop();
  }

  async save(item: CalendarItem): Promise<void> {
    const kind = (await this.transport.getItem(item.id)) ? 'updateItem' : 'createItem';
    await this.transport.applyCommand({ kind, item }, Date.now());
    void this.runner?.edited();
    await settle();
  }

  async titles(): Promise<string[]> {
    return (await this.transport.listItems()).map((i) => i.title).sort();
  }

  get phase(): string | undefined {
    return this.states.at(-1)?.phase;
  }
}

/** Lets every promise already under way finish. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

const pastUndo = (): Promise<unknown> => vi.advanceTimersByTimeAsync(5_100);

describe('SyncRunner', () => {
  it('sends an edit after the undo window and the other device gets it at once', async () => {
    const cloud = new FakeCloud();
    const [a, b] = [await Device.open(cloud), await Device.open(cloud)];
    await a.start();
    await b.start();
    await a.save(event('e1', 'Dinner'));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(cloud.revision).toBe(0);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(await b.titles()).toEqual(['Dinner']);
    expect(b.changed).toBe(1);
    expect(a.phase).toBe('idle');
  });

  it('does not fetch its own changes back', async () => {
    const cloud = new FakeCloud();
    const a = await Device.open(cloud);
    await a.start();
    await a.save(event('e1', 'Dinner'));
    await pastUndo();
    const pulls = cloud.calls.pull;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cloud.calls.pull).toBe(pulls);
    expect((await a.transport.ask({ method: 'cloudStatus' })).cursor).toBe(cloud.revision);
  });

  it('an undone edit is never sent', async () => {
    const cloud = new FakeCloud();
    const a = await Device.open(cloud);
    await a.start();
    await a.save(event('e1', 'Oops'));
    await a.transport.undo(Date.now());
    await pastUndo();
    expect(cloud.calls.push).toBe(0);
  });

  it('keeps edits made offline, also over a restart, and sends them later', async () => {
    const cloud = new FakeCloud();
    const storage = createMemoryStorage();
    const a = await Device.open(cloud, storage);
    await a.start();
    cloud.offline = true;
    await a.save(event('e1', 'On the train'));
    await pastUndo();
    expect(a.phase).toBe('offline');
    a.stop();

    const again = await Device.open(cloud, storage);
    await again.start(false);
    expect(again.phase).toBe('offline');
    cloud.offline = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(again.phase).toBe('idle');
    expect([...cloud.records.values()].map((r) => r.body?.title)).toEqual(['On the train']);
  });

  it('merges when another device was faster, and reports a real clash', async () => {
    const cloud = new FakeCloud();
    const [a, b] = [await Device.open(cloud), await Device.open(cloud)];
    await a.start();
    await b.start();
    await a.save(event('e1', 'Dinner'));
    await pastUndo();
    b.stop();
    await b.transport.applyCommand({ kind: 'updateItem', item: { ...event('e1', 'Dinner'), location: 'Ueno' } }, Date.now());
    await a.save(event('e1', 'Late dinner'));
    await pastUndo();
    await b.start(false);
    await pastUndo();
    expect(await a.transport.getItem('e1')).toMatchObject({ title: 'Late dinner', location: 'Ueno' });
    expect(b.conflicts).toEqual([]);

    b.stop();
    await b.transport.applyCommand({ kind: 'updateItem', item: { ...event('e1', 'Lunch'), location: 'Ueno' } }, Date.now());
    await a.save({ ...event('e1', 'Breakfast'), location: 'Ueno' });
    await pastUndo();
    await b.start(false);
    expect(b.conflicts).toEqual(['e1']);
    const { conflicts } = await b.transport.ask({ method: 'cloudStatus' });
    expect(conflictLines(conflicts[0].mine, (await b.transport.getItem('e1')) ?? null, 'UTC')).toEqual([
      { label: 'Title', mine: 'Lunch', theirs: 'Breakfast' },
    ]);
    await b.transport.ask({ method: 'cloudResolve', itemId: 'e1', keep: 'mine', newId: 'x' }, Date.now());
    await b.start(false);
    await pastUndo();
    expect(await a.titles()).toEqual(['Lunch']);
  });

  it('pushes again when another device writes in the middle', async () => {
    const cloud = new FakeCloud();
    const a = await Device.open(cloud);
    await a.start();
    await a.save(event('e1', 'Dinner'));
    cloud.beforePush = () => {
      cloud.revision += 1;
      cloud.records.set('item/e1', { kind: 'item', id: 'e1', revision: cloud.revision, body: { ...event('e1', 'Dinner'), notes: 'Bring wine' } as never });
    };
    await pastUndo();
    expect(await a.transport.getItem('e1')).toMatchObject({ title: 'Dinner', notes: 'Bring wine' });
    expect(a.phase).toBe('idle');
  });

  it('a record the server never takes does not hold up the others, and is tried again ever more slowly', async () => {
    const cloud = new FakeCloud();
    cloud.refuses.add('bad');
    const a = await Device.open(cloud);
    await a.start();
    await a.save(event('bad', 'Bad'));
    await a.save(event('good', 'Good'));
    await pastUndo();
    expect(cloud.records.has('item/good')).toBe(true);
    expect(a.phase).toBe('server');
    const pushes = cloud.calls.push;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(cloud.calls.push - pushes).toBeLessThan(30);
    cloud.refuses.clear();
    await vi.advanceTimersByTimeAsync(300_100);
    expect(a.phase).toBe('idle');
  });

  it('brings more than one page', async () => {
    const cloud = new FakeCloud();
    for (let i = 0; i < 1_203; i += 1) {
      cloud.revision += 1;
      cloud.records.set(`item/n${i}`, { kind: 'item', id: `n${i}`, revision: cloud.revision, body: event(`n${i}`, `N${i}`) as never });
    }
    const a = await Device.open(cloud);
    await a.start();
    expect(await a.titles()).toHaveLength(1_203);
    expect(cloud.calls).toEqual({ pull: 3, push: 0 });
  });

  it('is silent once stopped', async () => {
    const cloud = new FakeCloud();
    const a = await Device.open(cloud);
    await a.start();
    await a.save(event('e1', 'Dinner'));
    a.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cloud.calls.push).toBe(0);
  });
});

describe('what the account section says', () => {
  it('how the sync is doing', () => {
    expect(syncLine({ phase: 'offline', syncedAtMs: null }, 2, 'UTC')).toBe('Offline. 2 changes waiting.');
    expect(syncLine({ phase: 'offline', syncedAtMs: null }, 0, 'UTC')).toBe('Offline. Everything here is sent.');
    expect(syncLine({ phase: 'idle', syncedAtMs: NOW }, 1, 'UTC')).toBe('Sending 1 change in a moment');
    expect(syncLine({ phase: 'idle', syncedAtMs: NOW }, 0, 'UTC')).toContain('Up to date · 8 Dec 2026');
  });

  it('why signing in failed', () => {
    expect(accountErrorText({ code: 'invalid_credentials' })).toMatch(/don’t match/);
    expect(accountErrorText({ name: 'AuthRetryableFetchError' })).toMatch(/connection/);
    expect(accountErrorText({ code: 'brand_new_code' })).toMatch(/Try again/);
  });

  it('what differs, also when the other device deleted it', () => {
    const mine = event('e1', 'Dinner');
    expect(conflictLines(mine, null, 'UTC')).toEqual([{ label: 'Item', mine: '10 Dec, 10:00–11:00', theirs: 'Deleted' }]);
    expect(conflictLines(mine, { ...mine, colorHex: '#E8C87A' }, 'UTC')).toEqual([
      { label: 'Details', mine: 'Changed here', theirs: 'Changed there' },
    ]);
  });
});
