import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type Layer,
} from '../bridge';
import { formatImportHeadline, runIcsImport, type IcsFileLike } from '../utils/icsImport';
import {
  applyDeleteItemOpAsync,
  applyNudgeItemOpAsync,
  applyToggleCompleteOpAsync,
  applyUpdateItemOpAsync,
} from '../utils/occurrenceOps';
import { describeEngineError } from '../utils/engineErrors';
import {
  MAX_LAYER_NAME_LENGTH,
  buildSharedLayer,
  calendarChoices,
  canEditPeople,
  canRemoveLayer,
  draftFromLayer,
  isDefaultLocalLayer,
  isNoopPreferencePatch,
  layerDisplayName,
  setPreferencesCommand,
  upsertLayerCommand,
  validateSharedLayerDraft,
} from '../utils/layers';
import { attachIcsDropListeners, DRAG_STALE_MS } from '../hooks/useIcsDropTarget';
import { isTopLayer, layerCount, registerLayer, resetLayers, unregisterLayer } from '../utils/modalStack';
import { shouldCollapseTopBar } from '../utils/sheetLayout';
import { isRecurringFixedUtcMaster } from '../utils/recurrenceTz';
import { vi } from 'vitest';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
beforeAll(async () => {
  await initWasm({ wasmBytes });
});
const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});
async function makeTransport(): Promise<AsyncCoreBridgeTransport> {
  const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage(), seedItems: [] });
  disposers.push(() => sync.dispose());
  return toAsyncTransport(sync);
}
const ics = (name: string, text: string): IcsFileLike => ({ name, size: text.length, text: async () => text });

const vevent = (uid: string, extra = '') =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20260101T000000Z\r\nDTSTART:20260410T010000Z\r\nDTEND:20260410T020000Z\r\nSUMMARY:Ev ${uid}\r\n${extra}END:VEVENT\r\n`;
const wrap = (body: string, head = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//EN\r\n${head}${body}END:VCALENDAR\r\n`;

describe('QA import edge cases (real WASM)', () => {
  it('accepts a UTF-8 BOM prefix', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('bom.ics', '﻿' + wrap(vevent('a'))), {}, 1);
    expect(out.ok).toBe(true);
  });
  it('accepts LF-only line endings', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('lf.ics', wrap(vevent('a')).replace(/\r\n/g, '\n')), {}, 1);
    expect(out.ok).toBe(true);
  });
  it('VTODO-only file reports tasks without crashing', async () => {
    const t = await makeTransport();
    const todo = 'BEGIN:VTODO\r\nUID:t1\r\nDTSTAMP:20260101T000000Z\r\nSUMMARY:Do it\r\nEND:VTODO\r\n';
    const out = await runIcsImport(t, ics('todo.ics', wrap(todo)), {}, 1);
    expect(typeof out.ok).toBe('boolean');
  });
  it('empty VCALENDAR (no components)', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('empty.ics', wrap('')), {}, 1);
    if (out.ok) expect(out.report.noChanges).toBe(true);
  });
  it('empty file and whitespace file', async () => {
    const t = await makeTransport();
    for (const s of ['', '   \n']) {
      const out = await runIcsImport(t, ics('e.ics', s), {}, 1);
      expect(out.ok).toBe(false);
    }
  });
  it('replacement characters (non-UTF8 decoded) do not crash', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('x.ics', wrap(vevent('a').replace('Ev a', 'Caf��'))), {}, 1);
    expect(out.ok).toBe(true);
  });
  it('huge file (5000 events) imports in one undo step', async () => {
    const t = await makeTransport();
    let body = '';
    for (let i = 0; i < 5000; i += 1) body += vevent(`u${i}`);
    const out = await runIcsImport(t, ics('big.ics', wrap(body)), {}, 1);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.report.imported).toBe(5000);
    await t.undo(2);
    expect(await t.listItems()).toHaveLength(0);
  }, 30_000);
  it('same file twice concurrently: second is a no-op, single undo reverts everything', async () => {
    const t = await makeTransport();
    const f = ics('c.ics', wrap(vevent('a') + vevent('b')));
    const [a, b] = await Promise.all([runIcsImport(t, f, {}, 1), runIcsImport(t, f, {}, 2)]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.report.imported + b.report.imported).toBe(2);
    expect(a.report.noChanges !== b.report.noChanges).toBe(true);
    expect(await t.listItems()).toHaveLength(2);
  });
  it('layer demoted to viewer between imports: second import rejected, data intact', async () => {
    const t = await makeTransport();
    const f = ics('Trip.ics', wrap(vevent('a'), 'X-WR-CALNAME:Trip\r\n'));
    const first = await runIcsImport(t, f, {}, 1);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const layers = await t.listLayers();
    const l = layers.find((x) => x.id === first.report.layerId) as Layer;
    const viewer: Layer = {
      ...l,
      sharing: { ownerId: 'x', ownerDisplayName: 'X', myRole: 'viewer', members: [{ memberId: 'x', displayName: 'X', role: 'owner' }] },
    };
    await t.applyCommand(upsertLayerCommand(viewer), 2);
    const second = await runIcsImport(t, ics('Trip.ics', wrap(vevent('a') + vevent('b'), 'X-WR-CALNAME:Trip\r\n')), { layerId: l.id }, 3);
    expect(second.ok).toBe(false);
    expect((await t.listItems()).length).toBe(1);
  });
  it('same-named calendar in a viewer layer does not write into it', async () => {
    const t = await makeTransport();
    const viewer: Layer = {
      id: 'v', name: 'Trip', colorHex: '#7C9EF8',
      sharing: { ownerId: 'x', ownerDisplayName: 'X', myRole: 'viewer', members: [{ memberId: 'x', displayName: 'X', role: 'owner' }] },
      subscription: { showOnHome: true, colorOverride: null, muted: false },
    };
    await t.applyCommand(upsertLayerCommand(viewer), 1);
    const out = await runIcsImport(t, ics('Trip.ics', wrap(vevent('a'), 'X-WR-CALNAME:Trip\r\n')), {}, 2);
    const items = await t.listItems();
    expect(items.filter((i) => i.calendarId === 'v')).toHaveLength(0);
  });
});

describe('QA empty import', () => {
  it('empty VCALENDAR does not leave an empty layer or an undo step', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('empty.ics', wrap('')), {}, 1);
    expect(out.ok).toBe(true);
    expect(await t.listLayers()).toHaveLength(0);
    expect(await t.canUndo()).toBe(false);
  });
});

const viewerLayer = (id: string, role: 'viewer' | 'free_busy' | 'editor' = 'viewer'): Layer => ({
  id,
  name: `L ${id}`,
  colorHex: '#7C9EF8',
  sharing: {
    ownerId: 'aiko',
    ownerDisplayName: 'Aiko',
    myRole: role,
    members: [{ memberId: 'aiko', displayName: 'Aiko', role: 'owner' }],
  },
  subscription: { showOnHome: true, colorOverride: null, muted: false },
});

function ev(id: string, calendarId: string, extra: Record<string, unknown> = {}): never {
  return {
    id,
    calendarId,
    externalId: null,
    icalUid: null,
    kind: 'event',
    title: `T ${id}`,
    notes: '',
    location: '',
    timeMode: { kind: 'fixedUtc', startUtc: '2026-04-10T01:00:00Z', endUtc: '2026-04-10T02:00:00Z' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'localOnly',
    ...extra,
  } as never;
}

describe('QA read-only / busy: every UI mutation path is rejected without mutating', () => {
  it('create, update, delete, nudge, toggle, schedule, bulk shift all fail or skip on a viewer layer', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: [ev('a', 'v'), ev('b', 'v', { timeMode: { kind: 'unscheduled' }, kind: 'task' })],
    });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    await t.applyCommand(upsertLayerCommand(viewerLayer('v')), 1);
    const before = JSON.stringify(await t.listItems());

    const rejects: Array<() => Promise<unknown>> = [
      () => t.applyCommand({ kind: 'createItem', item: ev('new', 'v') }, 2),
      () => applyUpdateItemOpAsync(t, { ...(ev('a', 'v') as object), title: 'x' } as never, 2, 'UTC'),
      () => applyDeleteItemOpAsync(t, 'a', undefined, 2, 'UTC'),
      () => applyNudgeItemOpAsync(t, 'a', 15, undefined, 2, 'UTC'),
      () => applyToggleCompleteOpAsync(t, 'a', undefined, 2, 'UTC'),
      () =>
        t.applyCommand(
          {
            kind: 'scheduleItem',
            itemId: 'b',
            timeMode: { kind: 'fixedUtc', startUtc: '2026-04-10T05:00:00Z', endUtc: '2026-04-10T06:00:00Z' },
          },
          2,
        ),
    ];
    for (const run of rejects) {
      let err: unknown;
      try {
        await run();
      } catch (e) {
        err = e;
      }
      expect(err, 'must reject').toBeDefined();
      expect(describeEngineError(err).kind).toBe('layerReadOnly');
    }
    // Bulk shift: either rejects or leaves viewer items untouched.
    try {
      await t.bulkShiftRemaining('2026-04-10', 0, 30, 'UTC', 3);
    } catch (e) {
      expect(describeEngineError(e).kind).toBe('layerReadOnly');
    }
    expect(JSON.stringify(await t.listItems())).toBe(before);
  });

  it('free/busy layer projects redacted, readOnly+busyOnly cards', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: [ev('a', 'fb', { title: 'secret', notes: 'n', location: 'l' })],
    });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    await t.applyCommand(upsertLayerCommand(viewerLayer('fb', 'free_busy')), 1);
    const day = await t.projectDay('2026-04-10', 'UTC');
    const card = day.timedItems.find((i) => i.item.id === 'a')!;
    expect(card.busyOnly).toBe(true);
    expect(card.item.title).toBe('Busy');
    expect(JSON.stringify(card.item)).not.toMatch(/secret/);
  });

  it('demoting the layer after the draft was opened still rejects the save', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: [ev('a', 'trip')],
    });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    await t.applyCommand(upsertLayerCommand(viewerLayer('trip', 'editor')), 1);
    const draft = (await t.listItems())[0];
    await t.applyCommand(upsertLayerCommand(viewerLayer('trip', 'viewer')), 2);
    await expect(applyUpdateItemOpAsync(t, { ...draft, title: 'edited' }, 3, 'UTC')).rejects.toMatchObject({
      kind: 'layerReadOnly',
    });
    expect((await t.listItems())[0].title).toBe('T a');
  });
});

describe('QA calendars: names, removal protection, roles', () => {
  it('implicit default layer reads as Personal, not its raw id; others get a tidy name', () => {
    const implicit = { id: 'tokizora-local', name: 'tokizora-local', sharing: null } as Layer;
    expect(layerDisplayName(implicit)).toBe('Personal');
    expect(layerDisplayName({ id: 'local', name: 'Local', sharing: null } as Layer)).toBe('Personal');
    expect(layerDisplayName({ id: 'work-stuff', name: 'work-stuff', sharing: null } as Layer)).toBe('Work stuff');
    expect(layerDisplayName({ id: 'x', name: 'Japan Trip', sharing: null } as Layer)).toBe('Japan Trip');
    expect(layerDisplayName({ id: 'tokizora-local', name: '  ', sharing: null } as Layer)).toBe('Personal');
    // A shared layer that happens to use the id is not the default local layer.
    expect(isDefaultLocalLayer({ id: 'tokizora-local', sharing: viewerLayer('q').sharing })).toBe(false);
  });

  it('the default local layer cannot be removed; imported and shared layers can', () => {
    expect(canRemoveLayer({ id: 'tokizora-local', sharing: null })).toBe(false);
    expect(canRemoveLayer({ id: 'local', sharing: null })).toBe(false);
    expect(canRemoveLayer({ id: 'ics-1', sharing: null })).toBe(true);
    expect(canRemoveLayer(viewerLayer('v'))).toBe(true);
  });

  it('Personal is always a calendar choice even when it holds no events; viewers never are', () => {
    const choices = calendarChoices([viewerLayer('ed', 'editor'), viewerLayer('ro', 'viewer')]);
    expect(choices.map((c) => c.id)).toEqual(['tokizora-local', 'ed']);
    expect(layerDisplayName(choices[0])).toBe('Personal');
    const again = calendarChoices([{ id: 'tokizora-local', name: 'tokizora-local', sharing: null } as Layer]);
    expect(again).toHaveLength(1);
  });

  it('editors and viewers cannot edit people; editing never escalates my role to owner', () => {
    expect(canEditPeople(viewerLayer('e', 'editor'))).toBe(false);
    expect(canEditPeople(viewerLayer('v', 'viewer'))).toBe(false);
    const mine = buildSharedLayer({ name: 'Mine', colorHex: '#E8C87A', members: [] }, []);
    expect(canEditPeople({ ...mine, sharing: { ...mine.sharing!, members: [{ memberId: 'me', displayName: 'Me', role: 'owner' }] } })).toBe(true);
    const edited = buildSharedLayer(draftFromLayer(viewerLayer('e', 'editor')), [], viewerLayer('e', 'editor'));
    expect(edited.sharing!.myRole).toBe('editor');
  });

  it('validates empty, whitespace, over-long, duplicate (case/space insensitive) names and blank members', () => {
    const base = { colorHex: '#E8C87A', members: [] as never[] };
    expect(validateSharedLayerDraft({ ...base, name: '' }).ok).toBe(false);
    expect(validateSharedLayerDraft({ ...base, name: '   ' }).ok).toBe(false);
    expect(validateSharedLayerDraft({ ...base, name: 'x'.repeat(MAX_LAYER_NAME_LENGTH + 1) }).nameError).toMatch(/under/);
    expect(validateSharedLayerDraft({ ...base, name: 'x'.repeat(MAX_LAYER_NAME_LENGTH) }).ok).toBe(true);
    expect(validateSharedLayerDraft({ ...base, name: ' personal ' }, ['Personal']).nameError).toMatch(/already/);
    expect(
      validateSharedLayerDraft({ ...base, name: 'T', members: [{ displayName: '  ', role: 'viewer' }] }).memberErrors[0],
    ).toMatch(/name/);
    expect(
      validateSharedLayerDraft({
        ...base,
        name: 'T',
        members: [
          { displayName: 'Aiko', role: 'viewer' },
          { displayName: 'aiko', role: 'editor' },
        ],
      }).memberErrors[1],
    ).toMatch(/Already/);
  });

  it('two calendars with the same name get distinct ids; unicode/emoji-only names still get ids', () => {
    const a = buildSharedLayer({ name: 'Trip', colorHex: '#E8C87A', members: [] }, []);
    const b = buildSharedLayer({ name: 'Trip', colorHex: '#E8C87A', members: [] }, [a.id]);
    expect(a.id).not.toBe(b.id);
    const e = buildSharedLayer({ name: '🌸🌸', colorHex: '#E8C87A', members: [] }, []);
    expect(e.id.startsWith('shared-')).toBe(true);
    const j = buildSharedLayer({ name: '日本旅行', colorHex: '#E8C87A', members: [] }, []);
    expect(j.id).toBe('shared-日本旅行');
  });

  it('members with colliding names or reserved id "me" get unique ids', () => {
    const l = buildSharedLayer(
      {
        name: 'T',
        colorHex: '#E8C87A',
        members: [
          { displayName: 'Me', role: 'editor' },
          { displayName: 'A B', role: 'editor' },
          { displayName: 'a-b', handle: '', role: 'viewer' },
        ],
      },
      [],
    );
    const ids = l.sharing!.members.map((m) => m.memberId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('me');
  });

  it('create label says Create for new layers and Update after; editing members keeps the id', async () => {
    const t = await makeTransport();
    const layer = buildSharedLayer({ name: 'Japan Trip', colorHex: '#E8C87A', members: [{ displayName: 'Aiko', role: 'editor' }] }, []);
    const created = await t.applyCommand(upsertLayerCommand(layer), 1);
    expect(created.undoLabel).toBe('Create calendar "Japan Trip"');
    const stored = (await t.listLayers()).find((l) => l.id === layer.id)!;
    const edited = buildSharedLayer({ ...draftFromLayer(stored), members: [] }, [], stored);
    const updated = await t.applyCommand(upsertLayerCommand(edited), 2);
    expect(updated.undoLabel).toBe('Update calendar "Japan Trip"');
    expect((await t.listLayers()).filter((l) => l.id === layer.id)).toHaveLength(1);
    await t.undo(3);
    expect((await t.listLayers()).find((l) => l.id === layer.id)?.sharing?.members).toHaveLength(2);
  });

  it('upserting a layer for an id that already has items is an Update (implicit layer), not Create', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage(), seedItems: [ev('a', 'tokizora-local')] });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    const res = await t.applyCommand(
      upsertLayerCommand({ id: 'tokizora-local', name: 'Personal', colorHex: null, sharing: null, subscription: { showOnHome: true, colorOverride: null, muted: false } } as Layer),
      1,
    );
    expect(res.undoLabel).toBe('Update calendar "Personal"');
  });

  it('deleting the default layer with cascade is undoable in one step (core safety net)', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage(), seedItems: [ev('a', 'tokizora-local'), ev('b', 'tokizora-local')] });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    await t.applyCommand({ kind: 'deleteLayer', layerId: 'tokizora-local', cascade: true }, 1);
    expect(await t.listItems()).toHaveLength(0);
    await t.undo(2);
    expect(await t.listItems()).toHaveLength(2);
  });
});

describe('QA settings: undo + persistence + no-op double taps', () => {
  it('toggle is undoable and persists across a snapshot reload; patch no-op detection prevents empty undo steps', async () => {
    const storage = createMemoryStorage();
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: [] });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    const cur = await t.getEnginePreferences();
    expect(isNoopPreferencePatch(cur, { syncLocalOnlyItems: cur.syncLocalOnlyItems })).toBe(true);
    expect(isNoopPreferencePatch(cur, { syncLocalOnlyItems: !cur.syncLocalOnlyItems })).toBe(false);
    expect(isNoopPreferencePatch(cur, {})).toBe(true);
    expect(isNoopPreferencePatch(cur, { defaultRecurrenceTzMode: undefined })).toBe(true);

    await t.applyCommand(setPreferencesCommand(cur, { syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'followCurrent' }), 1);
    const reloaded = await makeTransportFrom(storage);
    expect(await reloaded.getEnginePreferences()).toMatchObject({ syncLocalOnlyItems: true, defaultRecurrenceTzMode: 'followCurrent' });
    // Undo history is session-only by design; undo in the live session and the undone value persists.
    await t.undo(2);
    expect(await t.getEnginePreferences()).toMatchObject({ syncLocalOnlyItems: false, defaultRecurrenceTzMode: 'origin' });
    const again = await makeTransportFrom(storage);
    expect(await again.getEnginePreferences()).toMatchObject({ syncLocalOnlyItems: false, defaultRecurrenceTzMode: 'origin' });
  });

  it('sync pref ON queues sync for local-only edits; undo within grace cancels it (no external update)', async () => {
    const t = await makeTransport();
    const cur = await t.getEnginePreferences();
    await t.applyCommand(setPreferencesCommand(cur, { syncLocalOnlyItems: true }), 1);
    await t.applyCommand({ kind: 'createItem', item: ev('a', 'tokizora-local') }, 1000);
    expect(await t.pendingSyncCount()).toBe(1);
    await t.undo(1500);
    expect(await t.pendingSyncCount()).toBe(0);
    expect(await t.flushDueSync(10_000)).toHaveLength(0);
  });
});

async function makeTransportFrom(storage: ReturnType<typeof createMemoryStorage>): Promise<AsyncCoreBridgeTransport> {
  const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: [] });
  disposers.push(() => sync.dispose());
  return toAsyncTransport(sync);
}

describe('QA inspector fluid toggle gating', () => {
  it('only recurring FixedUtc masters qualify: not floating, not one-off, not occurrence overrides', () => {
    const base = ev('m', 'x', { rrule: 'FREQ=WEEKLY' }) as never as Parameters<typeof isRecurringFixedUtcMaster>[0];
    expect(isRecurringFixedUtcMaster(base)).toBe(true);
    expect(isRecurringFixedUtcMaster({ ...base, rrule: null })).toBe(false);
    expect(isRecurringFixedUtcMaster({ ...base, recurrenceMasterId: 'm0' })).toBe(false);
    expect(
      isRecurringFixedUtcMaster({ ...base, timeMode: { kind: 'floatingLocal', startLocal: '2026-04-10T09:00:00', endLocal: '2026-04-10T10:00:00' } }),
    ).toBe(false);
    expect(isRecurringFixedUtcMaster({ ...base, timeMode: { kind: 'allDay', startDate: '2026-04-10', endDate: '2026-04-10' } })).toBe(false);
  });

  it('a projected occurrence is never a master (no fluid toggle) and the master still holds the rrule', async () => {
    const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: [ev('m', 'tokizora-local', { rrule: 'FREQ=DAILY;COUNT=5', originTz: 'Asia/Tokyo', recurrenceTzMode: 'origin' })],
    });
    disposers.push(() => sync.dispose());
    const t = toAsyncTransport(sync);
    const day = await t.projectDay('2026-04-11', 'UTC');
    const occ = day.timedItems.find((i) => i.item.recurrenceMasterId === 'm')!;
    expect(occ).toBeDefined();
    expect(isRecurringFixedUtcMaster(occ.item)).toBe(false);
    const master = await t.getItem('m');
    expect(master && isRecurringFixedUtcMaster(master)).toBe(true);
    expect(master?.originTz).toBe('Asia/Tokyo');
  });
});

describe('QA import copy', () => {
  it('an empty .ics reads as "No events found", not "already up to date"', async () => {
    const t = await makeTransport();
    const out = await runIcsImport(t, ics('empty.ics', wrap('')), {}, 1);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(formatImportHeadline(out.report)).toBe('No events found in empty.ics');
  });
});

describe('QA modal layer stack (Esc closes only the topmost)', () => {
  it('only the last registered layer is top; closing it promotes the previous', () => {
    resetLayers();
    const a = registerLayer();
    const b = registerLayer();
    expect(isTopLayer(a)).toBe(false);
    expect(isTopLayer(b)).toBe(true);
    unregisterLayer(b);
    expect(isTopLayer(a)).toBe(true);
    unregisterLayer(a);
    unregisterLayer(a);
    expect(layerCount()).toBe(0);
    expect(isTopLayer(a)).toBe(false);
  });
});

describe('QA top bar overflow', () => {
  it('collapses secondary actions below 640px only; bad widths never collapse', () => {
    expect(shouldCollapseTopBar(375)).toBe(true);
    expect(shouldCollapseTopBar(639)).toBe(true);
    expect(shouldCollapseTopBar(640)).toBe(false);
    expect(shouldCollapseTopBar(1280)).toBe(false);
    expect(shouldCollapseTopBar(0)).toBe(false);
    expect(shouldCollapseTopBar(Number.NaN)).toBe(false);
  });
});

describe('QA drop overlay lifecycle', () => {
  function setup() {
    const target = new EventTarget();
    const states: boolean[] = [];
    const files: string[] = [];
    const rejected: string[] = [];
    const detach = attachIcsDropListeners(target as never, {
      onFile: (f) => files.push(f.name),
      onRejected: (n) => rejected.push(n),
      onDragging: (d) => states.push(d),
    });
    const fire = (type: string, extra: Record<string, unknown> = {}): Event & { defaultPrevented: boolean } => {
      const e = new Event(type, { cancelable: true });
      Object.assign(e, extra);
      target.dispatchEvent(e);
      return e as never;
    };
    const fileDrag = { dataTransfer: { types: ['Files'], files: [] } };
    return { fire, states, files, rejected, detach, fileDrag };
  }
  const last = (a: boolean[]): boolean | undefined => a[a.length - 1];

  it('shows only for file drags (never for TBD item drags) and clears on leave, drop, Esc, dragend, blur', () => {
    const { fire, states, fileDrag, detach } = setup();
    fire('dragenter', { dataTransfer: { types: ['text/plain'] } });
    expect(states).toEqual([]);
    for (const clear of ['dragleave', 'drop', 'dragend', 'blur', 'keydown']) {
      fire('dragenter', fileDrag);
      expect(last(states)).toBe(true);
      if (clear === 'dragleave') fire('dragleave', fileDrag);
      else if (clear === 'drop') fire('drop', fileDrag);
      else if (clear === 'keydown') fire('keydown', { key: 'Escape' });
      else fire(clear);
      expect(last(states), clear).toBe(false);
    }
    detach();
  });

  it('nested enter/leave does not flicker, and a non-Escape key does not clear', () => {
    const { fire, states, fileDrag } = setup();
    fire('dragenter', fileDrag);
    fire('dragenter', fileDrag);
    fire('dragleave', fileDrag);
    expect(last(states)).toBe(true);
    fire('keydown', { key: 'a' });
    expect(last(states)).toBe(true);
    fire('dragleave', fileDrag);
    expect(last(states)).toBe(false);
  });

  it('prevents default on file drags only so the browser does not navigate to the file', () => {
    const { fire, fileDrag } = setup();
    expect(fire('dragover', fileDrag).defaultPrevented).toBe(true);
    expect(fire('drop', fileDrag).defaultPrevented).toBe(true);
    expect(fire('dragover', { dataTransfer: { types: ['text/plain'] } }).defaultPrevented).toBe(false);
  });

  it('a drag cancelled with no events clears after the heartbeat timeout; heartbeats keep it alive', () => {
    vi.useFakeTimers();
    try {
      const { fire, states, fileDrag } = setup();
      fire('dragenter', fileDrag);
      vi.advanceTimersByTime(DRAG_STALE_MS - 100);
      fire('dragover', fileDrag);
      vi.advanceTimersByTime(DRAG_STALE_MS - 100);
      expect(last(states)).toBe(true);
      vi.advanceTimersByTime(200);
      expect(last(states)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drop routes .ics to onFile and others to onRejected; multiple files pick the first .ics', () => {
    const { fire, files, rejected } = setup();
    const f = (name: string) => ({ name }) as File;
    fire('drop', { dataTransfer: { types: ['Files'], files: [f('a.png'), f('b.ics')] } });
    fire('drop', { dataTransfer: { types: ['Files'], files: [f('a.png')] } });
    fire('drop', { dataTransfer: { types: ['Files'], files: [] } });
    expect(files).toEqual(['b.ics']);
    expect(rejected).toEqual(['a.png']);
  });

  it('detaching clears the overlay and removes every listener', () => {
    const { fire, states, fileDrag, detach } = setup();
    fire('dragenter', fileDrag);
    detach();
    expect(last(states)).toBe(false);
    const n = states.length;
    fire('dragenter', fileDrag);
    expect(states.length).toBe(n);
  });
});
