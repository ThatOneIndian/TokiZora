import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  TauriCoreTransport,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type CalendarItem,
  type Layer,
  type TauriInvokeFn,
} from '../bridge';
import { describeEngineError, isReadOnlyError } from '../utils/engineErrors';
import {
  ICS_HELP_TEXT,
  formatImportCounts,
  formatImportHeadline,
  isIcsFile,
  pickIcsFile,
  runIcsImport,
  type IcsFileLike,
} from '../utils/icsImport';
import { buildLayerColorMap, resolveCardAccent } from '../utils/layerStyle';
import {
  LAYER_PALETTE,
  buildSharedLayer,
  deleteLayerCommand,
  describeLayerRemoval,
  draftFromLayer,
  isLayerReadOnly,
  layerItemCount,
  memberCount,
  setPreferencesCommand,
  subscriptionCommand,
  uniqueLayerId,
  upsertLayerCommand,
  validateSharedLayerDraft,
  writableLayers,
} from '../utils/layers';
import {
  isFluidTimezone,
  isRecurringFixedUtcMaster,
  stampOriginTz,
  withFluidTimezone,
} from '../utils/recurrenceTz';
import { planSheetLayout } from '../utils/sheetLayout';
import { YOZORA_TOKENS } from '../theme/tokens';
import { MONDAY_24H } from './fixtures/locale';

const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const FIXTURES = resolve(__dirname, '../../../../crates/tokizora-core/tests/fixtures');

beforeAll(async () => {
  await initWasm({ wasmBytes });
});

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()?.();
});

async function makeTransport(
  storage = createMemoryStorage(),
  seedItems: CalendarItem[] = [],
): Promise<{ sync: WasmCoreTransport; t: AsyncCoreBridgeTransport }> {
  const sync = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems });
  disposers.push(() => sync.dispose());
  return { sync, t: toAsyncTransport(sync) };
}

function fixtureFile(name: string): IcsFileLike {
  const text = readFileSync(resolve(FIXTURES, name), 'utf8');
  return { name, size: text.length, text: async () => text };
}

function fixedItem(id: string, calendarId: string, extra: Partial<CalendarItem> = {}): CalendarItem {
  return {
    id,
    calendarId,
    externalId: null,
    icalUid: null,
    kind: 'event',
    title: `Title ${id}`,
    notes: 'private notes',
    location: 'private place',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-10T01:00:00Z',
      endUtc: '2026-04-10T02:00:00Z',
    },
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
  };
}

function sharedLayer(id: string, role: 'owner' | 'editor' | 'viewer' | 'free_busy'): Layer {
  return {
    id,
    name: `Trip ${id}`,
    colorHex: '#64D2C5',
    sharing: {
      ownerId: 'aiko',
      ownerDisplayName: 'Aiko',
      myRole: role,
      members: [{ memberId: 'aiko', displayName: 'Aiko', role: 'owner' }],
    },
    subscription: { showOnHome: true, colorOverride: null, muted: false },
  };
}

describe('Import .ics flow (real WASM engine)', () => {
  it('imports a Google export: summary counts, new layer, one-step undo removes every item', async () => {
    const { t } = await makeTransport();
    const before = await t.listItems();

    const outcome = await runIcsImport(t, fixtureFile('google.ics'), {}, 1_000);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const { report } = outcome;
    expect(report.layerName).toBe('Family Calendar');
    expect(report.imported).toBeGreaterThan(0);
    expect(report.noChanges).toBe(false);
    expect(formatImportCounts(report)).toContain(`${report.imported} added`);
    expect(formatImportHeadline(report)).toContain('Family Calendar');

    const after = await t.listItems();
    expect(after.length).toBeGreaterThan(before.length);
    const layers = await t.listLayers();
    expect(layers.some((l) => l.id === report.layerId)).toBe(true);
    expect(after.every((i) => i.calendarId === report.layerId)).toBe(true);

    // The toast's Undo is the engine's single undo step.
    expect(await t.canUndo()).toBe(true);
    await t.undo(2_000);
    expect(await t.listItems()).toHaveLength(before.length);
  });

  it('re-importing the same file is idempotent and reports "already up to date" with nothing to undo', async () => {
    const { t } = await makeTransport();
    await runIcsImport(t, fixtureFile('apple.ics'), {}, 1_000);
    const count = (await t.listItems()).length;
    const again = await runIcsImport(t, fixtureFile('apple.ics'), {}, 2_000);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.report.noChanges).toBe(true);
    expect(again.report.imported).toBe(0);
    expect(formatImportHeadline(again.report)).toMatch(/already up to date/);
    expect((await t.listItems()).length).toBe(count);
  });

  it('surfaces engine warnings (VALARM/ATTENDEE, unknown TZID, tasks) in the report for the expandable list', async () => {
    const { t } = await makeTransport();
    const apple = await runIcsImport(t, fixtureFile('apple.ics'), {}, 1_000);
    const outlook = await runIcsImport(t, fixtureFile('outlook.ics'), {}, 1_000);
    expect(apple.ok && outlook.ok).toBe(true);
    if (!apple.ok || !outlook.ok) return;
    expect(apple.report.warnings.map((w) => w.message)).toEqual(
      expect.arrayContaining([expect.stringMatching(/VALARM/), expect.stringMatching(/ATTENDEE/)]),
    );
    expect(apple.report.warnings[0].uid).toBe('ABCD-1234-APPLE');
    expect(outlook.report.warnings.some((w) => /unknown TZID/.test(w.message))).toBe(true);
    expect(outlook.report.imported).toBe(4);
  });

  it('turns a garbage file into a Warm Coral failure (invalidIcs) and leaves the calendar untouched', async () => {
    const { t } = await makeTransport();
    const bad: IcsFileLike = { name: 'notes.ics', text: async () => 'hello, this is not a calendar' };
    const out = await runIcsImport(t, bad, {}, 1_000);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.failure.kind).toBe('invalidIcs');
    expect(out.failure.title).toMatch(/read that file/);
    expect(await t.listItems()).toHaveLength(0);
    expect(await t.canUndo()).toBe(false);
  });

  it('importing into a read-only layer is rejected gracefully (layerReadOnly), never thrown', async () => {
    const { t } = await makeTransport();
    await t.applyCommand(upsertLayerCommand(sharedLayer('ro', 'viewer')), 1);
    const out = await runIcsImport(t, fixtureFile('google.ics'), { layerId: 'ro' }, 2);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.failure.kind).toBe('layerReadOnly');
    expect(out.failure.title).toBe('Read-only calendar');
    expect(await t.listItems()).toHaveLength(0);
  });

  it('works identically through the Tauri transport (IPC arg names) and rejects oversize / unreadable files', async () => {
    const { sync } = await makeTransport();
    const seen: Array<{ cmd: string; args: Record<string, unknown> }> = [];
    const invokeFn: TauriInvokeFn = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      seen.push({ cmd, args: args ?? {} });
      if (cmd !== 'tokizora_import_ics') throw { kind: 'invalidArgument', message: cmd };
      return sync.importIcs(args!.icsText as string, args!.options as never, args!.nowMs as number) as T;
    };
    const tauri = new TauriCoreTransport({ invokeFn });
    const out = await runIcsImport(tauri, fixtureFile('google.ics'), {}, 5);
    expect(out.ok).toBe(true);
    expect(seen[0].cmd).toBe('tokizora_import_ics');
    expect(typeof seen[0].args.icsText).toBe('string');

    const { t } = await makeTransport();
    const huge = await runIcsImport(t, { name: 'x.ics', size: 999_999_999, text: async () => '' });
    expect(huge.ok).toBe(false);
    const unreadable = await runIcsImport(t, {
      name: 'x.ics',
      text: async () => {
        throw new Error('NotReadableError');
      },
    });
    expect(unreadable.ok).toBe(false);
  });

  it('recognises .ics files from pickers and drops, and mentions the supported sources', () => {
    expect(isIcsFile({ name: 'Holiday.ICS' })).toBe(true);
    expect(isIcsFile({ name: 'download', type: 'text/calendar' })).toBe(true);
    expect(isIcsFile({ name: 'photo.png', type: 'image/png' })).toBe(false);
    expect(pickIcsFile([{ name: 'a.png' }, { name: 'b.ics' }])?.name).toBe('b.ics');
    expect(pickIcsFile([{ name: 'a.png' }])).toBeNull();
    expect(pickIcsFile(null)).toBeNull();
    for (const src of ['Google', 'Apple', 'Outlook', 'Proton', 'Fastmail']) {
      expect(ICS_HELP_TEXT).toContain(src);
    }
  });
});

describe('Settings: engine preferences via the reversible command', () => {
  it('sync-local-only toggle is undoable and changes the pending sync count', async () => {
    const { t } = await makeTransport();
    expect((await t.getEnginePreferences()).syncLocalOnlyItems).toBe(false);

    // Default (off): a local-only create is never queued for provider sync.
    await t.applyCommand({ kind: 'createItem', item: fixedItem('a', 'local') }, 1_000);
    expect(await t.pendingSyncCount()).toBe(0);

    const current = await t.getEnginePreferences();
    const res = await t.applyCommand(setPreferencesCommand(current, { syncLocalOnlyItems: true }), 2_000);
    expect(res.undoLabel.length).toBeGreaterThan(0);
    expect((await t.getEnginePreferences()).syncLocalOnlyItems).toBe(true);

    await t.applyCommand({ kind: 'createItem', item: fixedItem('b', 'local') }, 3_000);
    expect(await t.pendingSyncCount()).toBeGreaterThan(0);

    // Undo the create, then undo the preference flip: back to the stay-local default.
    await t.undo(3_500);
    await t.undo(3_600);
    expect((await t.getEnginePreferences()).syncLocalOnlyItems).toBe(false);
    expect(await t.pendingSyncCount()).toBe(0);
  });

  it('default recurrence mode is stamped on NEW repeating FixedUtc masters only, never existing series', async () => {
    const { t } = await makeTransport();
    const master = (id: string): CalendarItem =>
      stampOriginTz(
        fixedItem(id, 'local', { rrule: 'FREQ=WEEKLY;BYDAY=FR', title: id }),
        'Asia/Tokyo',
      );

    await t.applyCommand({ kind: 'createItem', item: master('before') }, 1);
    expect((await t.getItem('before'))?.recurrenceTzMode).toBe('origin');

    const prefs = await t.getEnginePreferences();
    await t.applyCommand(setPreferencesCommand(prefs, { defaultRecurrenceTzMode: 'followCurrent' }), 2);
    await t.applyCommand({ kind: 'createItem', item: master('after') }, 3);

    expect((await t.getItem('before'))?.recurrenceTzMode).toBe('origin');
    expect((await t.getItem('after'))?.recurrenceTzMode).toBe('followCurrent');

    await t.undo(4);
    await t.undo(5);
    expect((await t.getEnginePreferences()).defaultRecurrenceTzMode).toBe('origin');
  });
});

describe('originTz stamping and the per-item fluid timezone toggle', () => {
  it('stamps the current view timezone on new repeating FixedUtc masters only', () => {
    const master = fixedItem('m', 'local', { rrule: 'FREQ=DAILY' });
    expect(isRecurringFixedUtcMaster(master)).toBe(true);
    expect(stampOriginTz(master, 'America/Los_Angeles').originTz).toBe('America/Los_Angeles');
    // Never overwrites an existing origin.
    expect(stampOriginTz({ ...master, originTz: 'Asia/Tokyo' }, 'UTC').originTz).toBe('Asia/Tokyo');
    // Non-recurring, occurrence overrides and floating items are untouched.
    const single = fixedItem('s', 'local');
    expect(stampOriginTz(single, 'UTC')).toBe(single);
    const occurrence = fixedItem('o', 'local', { rrule: 'FREQ=DAILY', recurrenceMasterId: 'm' });
    expect(stampOriginTz(occurrence, 'UTC')).toBe(occurrence);
    const floating = fixedItem('f', 'local', {
      rrule: 'FREQ=DAILY',
      timeMode: { kind: 'floatingLocal', startLocal: '2026-04-10T09:00:00', endLocal: '2026-04-10T10:00:00' },
    });
    expect(stampOriginTz(floating, 'UTC')).toBe(floating);
  });

  it('persists originTz through the engine and fluid toggle through UpdateItem', async () => {
    const { t } = await makeTransport();
    await t.applyCommand(
      { kind: 'createItem', item: stampOriginTz(fixedItem('series', 'local', { rrule: 'FREQ=WEEKLY' }), 'Asia/Tokyo') },
      1,
    );
    const created = (await t.getItem('series'))!;
    expect(created.originTz).toBe('Asia/Tokyo');
    expect(isFluidTimezone(created)).toBe(false);

    const fluid = withFluidTimezone(created, true, 'Europe/Paris');
    expect(fluid.recurrenceTzMode).toBe('followCurrent');
    expect(fluid.originTz).toBe('Asia/Tokyo');
    await t.applyCommand({ kind: 'updateItem', item: fluid }, 2);
    expect(isFluidTimezone((await t.getItem('series'))!)).toBe(true);

    await t.undo(3);
    expect(isFluidTimezone((await t.getItem('series'))!)).toBe(false);

    // Non-recurring items are left alone by the toggle helper.
    const single = fixedItem('single', 'local');
    expect(withFluidTimezone(single, true, 'UTC')).toBe(single);
  });
});

describe('Calendars panel logic', () => {
  const day = ['2026-04-10', '2026-04-11'] as const;

  it('show-on-home hides a layer from the projection and includeHiddenLayers still reveals it', async () => {
    const { t } = await makeTransport(undefined, [
      fixedItem('mine', 'home'),
      fixedItem('trip-ev', 'trip', { timeMode: { kind: 'fixedUtc', startUtc: '2026-04-10T03:00:00Z', endUtc: '2026-04-10T04:00:00Z' } }),
    ]);
    const layers = await t.listLayers();
    const trip = layers.find((l) => l.id === 'trip')!;
    expect(trip).toBeDefined(); // implicit layer is listed

    const titles = async (hidden = false): Promise<string[]> =>
      (await t.projectRange(day[0], day[1], 'UTC', null, hidden)).days[0].timedItems.map((i) => i.item.id).sort();
    expect(await titles()).toEqual(['mine', 'trip-ev']);

    await t.applyCommand(subscriptionCommand(trip, { showOnHome: false }), 1);
    expect(await titles()).toEqual(['mine']);
    expect(await titles(true)).toEqual(['mine', 'trip-ev']);
    expect((await t.listLayers()).find((l) => l.id === 'trip')?.subscription.showOnHome).toBe(false);

    await t.undo(2);
    expect(await titles()).toEqual(['mine', 'trip-ev']);
  });

  it('colour override is applied to projected layerColor and reset restores the layer colour', async () => {
    const { t } = await makeTransport();
    await t.applyCommand(upsertLayerCommand({ ...sharedLayer('col', 'editor'), colorHex: '#64D2C5' }), 1);
    await t.applyCommand({ kind: 'createItem', item: fixedItem('c1', 'col') }, 2);
    const layer = (await t.listLayers()).find((l) => l.id === 'col')!;

    const colorOf = async (): Promise<string | null | undefined> =>
      (await t.projectDay('2026-04-10', 'UTC')).timedItems[0].layerColor;
    expect(await colorOf()).toBe('#64D2C5');

    await t.applyCommand(subscriptionCommand(layer, { colorOverride: LAYER_PALETTE[3].hex }), 3);
    expect(await colorOf()).toBe('#E684A7');
    expect(buildLayerColorMap(await t.listLayers()).col).toBe('#E684A7');

    const withOverride = (await t.listLayers()).find((l) => l.id === 'col')!;
    await t.applyCommand(subscriptionCommand(withOverride, { colorOverride: null }), 4);
    expect(await colorOf()).toBe('#64D2C5');
  });

  it('create shared calendar (Japan Trip) persists across a snapshot reload with me as owner', async () => {
    const storage = createMemoryStorage();
    const { t } = await makeTransport(storage);

    const draft = {
      name: ' Japan Trip ',
      colorHex: '#64d2c5',
      members: [
        { displayName: 'Aiko', handle: 'aiko@example.test', role: 'editor' as const },
        { displayName: 'Ken', role: 'viewer' as const },
        { displayName: 'Mio', role: 'free_busy' as const },
      ],
    };
    expect(validateSharedLayerDraft(draft, []).ok).toBe(true);
    const layer = buildSharedLayer(draft, (await t.listLayers()).map((l) => l.id));
    expect(layer.id).toBe('shared-japan-trip');
    expect(layer.name).toBe('Japan Trip');
    expect(layer.colorHex).toBe('#64D2C5');
    expect(layer.sharing).toMatchObject({ ownerId: 'me', myRole: 'owner', remoteId: null });
    expect(layer.sharing!.members.map((m) => `${m.memberId}:${m.role}`)).toEqual([
      'me:owner',
      'm-aiko-example-test:editor',
      'm-ken:viewer',
      'm-mio:free_busy',
    ]);
    expect(memberCount(layer)).toBe(4);

    const res = await t.applyCommand(upsertLayerCommand(layer), 10);
    expect(res.canUndo).toBe(true);

    // Reload from the persisted snapshot (new transport, same storage) -> still there.
    const { t: reloaded } = await makeTransport(storage);
    const stored = (await reloaded.listLayers()).find((l) => l.id === 'shared-japan-trip');
    expect(stored?.sharing?.members).toHaveLength(4);
    expect(stored?.sharing?.myRole).toBe('owner');
    expect(isLayerReadOnly(stored!)).toBe(false);
    expect(writableLayers([stored!])).toHaveLength(1);

    // Editing members later keeps the same layer id and member ids.
    const edited = buildSharedLayer(
      { ...draftFromLayer(stored!), members: draftFromLayer(stored!).members.slice(0, 2) },
      [],
      stored,
    );
    expect(edited.id).toBe(stored!.id);
    expect(edited.sharing!.members.map((m) => m.memberId)).toEqual(['me', 'm-aiko-example-test', 'm-ken']);
    await reloaded.applyCommand(upsertLayerCommand(edited), 11);
    expect((await reloaded.listLayers()).find((l) => l.id === stored!.id)?.sharing?.members).toHaveLength(3);
  });

  it('validates names and members, makes unique ids, and describes removal', () => {
    expect(validateSharedLayerDraft({ name: '  ', colorHex: '#E8C87A', members: [] }).nameError).toMatch(/name/);
    expect(
      validateSharedLayerDraft({ name: 'japan trip', colorHex: '#E8C87A', members: [] }, ['Japan Trip']).nameError,
    ).toMatch(/already/);
    // Editing keeps its own name valid.
    expect(
      validateSharedLayerDraft({ name: 'Japan Trip', colorHex: '#E8C87A', members: [] }, ['Japan Trip'], 'Japan Trip').ok,
    ).toBe(true);
    const dup = validateSharedLayerDraft({
      name: 'X',
      colorHex: '#E8C87A',
      members: [
        { displayName: 'Aiko', role: 'editor' },
        { displayName: 'aiko', role: 'viewer' },
        { displayName: '', role: 'viewer' },
      ],
    });
    expect(dup.ok).toBe(false);
    expect(dup.memberErrors).toEqual([null, 'Already on the list.', 'Add a name for this person.']);

    expect(uniqueLayerId('Japan Trip', ['shared-japan-trip', 'shared-japan-trip-2'])).toBe('shared-japan-trip-3');
    expect(uniqueLayerId('!!!', [])).toBe('shared-calendar');

    const l = sharedLayer('x', 'owner');
    expect(describeLayerRemoval(l, 3).body).toContain('3 events');
    expect(describeLayerRemoval(l, 0).body).toContain('no events');
    expect(deleteLayerCommand('x', 2)).toEqual({ kind: 'deleteLayer', layerId: 'x', cascade: true });
    expect(deleteLayerCommand('x', 0)).toEqual({ kind: 'deleteLayer', layerId: 'x', cascade: false });
  });

  it('deleteLayer with cascade removes the layer and its items in one undoable step', async () => {
    const { t } = await makeTransport(undefined, [fixedItem('k1', 'doomed'), fixedItem('k2', 'doomed'), fixedItem('keep', 'home')]);
    expect(layerItemCount(await t.listItems(), 'doomed')).toBe(2);
    // Without cascade the engine refuses; the UI always sends cascade when items exist.
    await expect(t.applyCommand({ kind: 'deleteLayer', layerId: 'doomed' }, 1)).rejects.toBeDefined();
    await t.applyCommand(deleteLayerCommand('doomed', 2), 2);
    expect((await t.listItems()).map((i) => i.id)).toEqual(['keep']);
    await t.undo(3);
    expect(await t.listItems()).toHaveLength(3);
  });
});

describe('Read-only layers: graceful errors and rendering inputs', () => {
  it('describeEngineError maps layerReadOnly from a real write rejection to calm copy', async () => {
    const { t } = await makeTransport();
    await t.applyCommand(upsertLayerCommand(sharedLayer('v', 'viewer')), 1);

    let caught: unknown;
    try {
      await t.applyCommand({ kind: 'createItem', item: fixedItem('nope', 'v') }, 2);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(isReadOnlyError(caught)).toBe(true);
    const failure = describeEngineError(caught);
    expect(failure.kind).toBe('layerReadOnly');
    expect(failure.title).toBe('Read-only calendar');
    expect(failure.detail).toMatch(/read-only/i);
    expect(await t.listItems()).toHaveLength(0);
  });

  it('describes other failures without leaking raw objects', () => {
    expect(describeEngineError({ kind: 'invalidLayer', message: 'name empty' })).toMatchObject({
      kind: 'invalidLayer',
      detail: 'name empty',
    });
    expect(describeEngineError('boom').detail).toBe('boom');
    expect(describeEngineError(undefined).kind).toBe('unknown');
    expect(describeEngineError({ kind: 'layerNotFound', message: 'x' }).title).toBe('Calendar not found');
  });

  it('projection flags readOnly/busyOnly and resolveCardAccent renders busy neutral, floating teal, layer colour first', async () => {
    const { t } = await makeTransport(undefined, [
      fixedItem('viewer-ev', 'viewer-l'),
      fixedItem('busy-ev', 'busy-l'),
      fixedItem('float', 'float-l', {
        timeMode: { kind: 'floatingLocal', startLocal: '2026-04-10T09:00:00', endLocal: '2026-04-10T10:00:00' },
      }),
    ]);
    await t.applyCommand(upsertLayerCommand({ ...sharedLayer('viewer-l', 'viewer'), colorHex: '#E684A7' }), 1);
    await t.applyCommand(upsertLayerCommand({ ...sharedLayer('busy-l', 'free_busy'), colorHex: '#E684A7' }), 2);
    await t.applyCommand(upsertLayerCommand({ ...sharedLayer('float-l', 'editor'), colorHex: '#E684A7' }), 3);

    const items = (await t.projectDay('2026-04-10', 'UTC')).timedItems;
    const viewer = items.find((i) => i.item.id === 'viewer-ev')!;
    const busy = items.find((i) => i.item.id === 'busy-ev')!;
    const float = items.find((i) => i.item.id === 'float')!;

    expect(viewer.readOnly).toBe(true);
    expect(viewer.busyOnly).toBeFalsy();
    expect(viewer.item.title).toBe('Title viewer-ev');
    expect(busy.busyOnly).toBe(true);
    expect(busy.item.title).toBe('Busy');
    expect(busy.item.notes).toBe('');

    expect(resolveCardAccent(viewer, YOZORA_TOKENS)).toEqual({ color: '#E684A7', tone: 'layer' });
    expect(resolveCardAccent(busy, YOZORA_TOKENS).tone).toBe('busy');
    expect(resolveCardAccent(float, YOZORA_TOKENS)).toEqual({ color: YOZORA_TOKENS.teal, tone: 'floating' });
  });
});

describe('sheet layout', () => {
  it('uses full-screen sheets at 375px and a side sheet on desktop', () => {
    expect(planSheetLayout(375)).toEqual({ fullScreen: true, width: '100%' });
    expect(planSheetLayout(639).fullScreen).toBe(true);
    expect(planSheetLayout(1280)).toEqual({ fullScreen: false, width: 480 });
    expect(planSheetLayout(0).fullScreen).toBe(false);
  });
});
