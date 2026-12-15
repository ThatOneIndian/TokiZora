import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem } from '../bridge';
import { PLACES, bucketFor, bucketWords, isFolded, moveTargets, placeOf, setFolded } from '../utils/taskBuckets';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

const task = (id: string, extra: Partial<CalendarItem> = {}): CalendarItem =>
  ({
    id, calendarId: 'local', kind: 'task', title: id, notes: '', location: '', timeMode: { kind: 'unscheduled' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
    syncState: 'localOnly', ...extra,
  }) as CalendarItem;

const NOW = Date.parse('2026-12-08T10:00:00Z');

async function start(items: CalendarItem[]) {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: items, readLocale: MONDAY_24H });
  open.push(transport);
  return transport;
}

describe('this week and this month', () => {
  it('sorts the unscheduled items into the four places and moves them with setBucket', async () => {
    const transport = await start([
      task('rent', { bucket: { span: 'month', from: '2026-12-01' } }),
      task('plan', { bucket: { span: 'week', from: '2026-12-08' } }),
      task('hotel', { bucket: { span: 'week', from: '2026-12-21' } }),
      task('photos'),
    ]);
    const ids = (b: CalendarItem[]) => b.map((i) => i.id);
    const buckets = () => transport.ask({ method: 'taskBuckets', viewTz: 'UTC' }, NOW);
    expect(ids(buckets().thisWeek)).toEqual(['plan']);
    expect(ids(buckets().thisMonth)).toEqual(['rent']);
    expect(ids(buckets().later)).toEqual(['hotel']);
    expect(ids(buckets().someday)).toEqual(['photos']);

    transport.applyCommand({ kind: 'setBucket', itemId: 'photos', span: 'week', viewTz: 'UTC' }, NOW);
    expect(ids(buckets().thisWeek).sort()).toEqual(['photos', 'plan']);
    transport.applyCommand({ kind: 'setBucket', itemId: 'photos', viewTz: 'UTC' }, NOW);
    expect(ids(buckets().someday)).toEqual(['photos']);
  });

  it('names the places, what each can move to, and what a draft says', () => {
    expect(PLACES.map((p) => p.title)).toEqual(['This week', 'This month', 'Someday']);
    expect(moveTargets('thisWeek').map((p) => p.title)).toEqual(['This month', 'Someday']);
    expect(moveTargets('later').map((p) => p.title)).toEqual(['This week', 'This month', 'Someday']);
    expect(bucketFor('week', '2026-12-08')).toEqual({ span: 'week', from: '2026-12-08' });
    expect(bucketFor(null, '2026-12-08')).toBeNull();
    expect(placeOf({ bucket: { span: 'month', from: '2026-12-08' } })).toBe('thisMonth');
    expect(placeOf({})).toBe('someday');
    expect(bucketWords({ span: 'week', from: '2026-12-08' })).toBe('This week');
    expect(bucketWords(undefined)).toBeNull();
  });

  it('keeps folds while the app is open, Later folded at first', () => {
    expect(isFolded('later')).toBe(true);
    expect(isFolded('thisWeek')).toBe(false);
    setFolded('thisWeek', true);
    expect(isFolded('thisWeek')).toBe(true);
    setFolded('thisWeek', false);
  });

  it('puts a task in its week from Quick Add and takes the bucket off when it gets a time', async () => {
    const transport = await start([]);
    const parsed = transport.parseQuickAdd('Call mum this week', '2026-12-08', 'UTC');
    expect(bucketWords(parsed.draft.bucket)).toBe('This week');
    transport.applyCommand({ kind: 'createItem', item: parsed.draft }, NOW);
    const stored = transport.listItems()[0];
    transport.applyCommand(
      { kind: 'updateItem', item: { ...stored, timeMode: { kind: 'allDay', startDate: '2026-12-09', endDate: '2026-12-09' } } },
      NOW,
    );
    expect(transport.listItems()[0].bucket ?? null).toBeNull();
  });
});
