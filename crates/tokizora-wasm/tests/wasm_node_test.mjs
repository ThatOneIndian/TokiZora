import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initSync, parseQuickAdd, WasmEngine, wasm_version } from '../../../apps/web/src/wasm/tokizora_wasm.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../../..');
const srcWasmPath = resolve(rootDir, 'apps/web/src/wasm/tokizora_wasm_bg.wasm');
const publicWasmPath = resolve(rootDir, 'apps/web/public/wasm/tokizora_wasm_bg.wasm');
const wasmJsPath = resolve(rootDir, 'apps/web/src/wasm/tokizora_wasm.js');

const wasmBytes = readFileSync(srcWasmPath);
initSync({ module: wasmBytes });

function assertPlainJsonCompatible(value, path = 'root') {
  if (value === null || value === undefined) {
    return;
  }
  const t = typeof value;
  assert.notEqual(t, 'bigint', `Unexpected BigInt at ${path}`);
  assert.notEqual(t, 'symbol', `Unexpected Symbol at ${path}`);
  assert.notEqual(t, 'function', `Unexpected Function at ${path}`);
  if (t === 'string' || t === 'number' || t === 'boolean') {
    return;
  }
  assert.equal(value instanceof Map, false, `Unexpected Map instance at ${path}`);
  assert.equal(value instanceof Set, false, `Unexpected Set instance at ${path}`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertPlainJsonCompatible(value[i], `${path}[${i}]`);
    }
    return;
  }
  const proto = Object.getPrototypeOf(value);
  assert.ok(
    proto === Object.prototype || proto === null,
    `Unexpected non-plain object (${proto?.constructor?.name ?? 'unknown'}) at ${path}`
  );
  for (const [k, v] of Object.entries(value)) {
    assertPlainJsonCompatible(v, `${path}.${k}`);
  }
}

function assertWasmError(fn, expectedKind, label) {
  let caught;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected error (${expectedKind}) for ${label}, but succeeded`);
  assert.ok(caught instanceof Error, `Expected Error instance for ${label}, got ${typeof caught}`);
  assert.equal(caught.kind, expectedKind, `Unexpected error kind for ${label}: ${caught.message}`);
  return caught;
}

function makeItem(overrides) {
  return {
    id: 'item-default',
    calendarId: 'local',
    externalId: null,
    icalUid: null,
    kind: 'event',
    title: 'Untitled',
    notes: '',
    location: '',
    timeMode: { kind: 'unscheduled' },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: null,
    syncState: 'localOnly',
    ...overrides,
  };
}

let passed = 0;
function runTest(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// 1. Artifact integrity
runTest('artifact integrity & version consistency', () => {
  const publicBytes = readFileSync(publicWasmPath);
  assert.ok(wasmBytes.length > 0, 'WASM binary should be non-empty');
  assert.equal(
    Buffer.compare(wasmBytes, publicBytes),
    0,
    'apps/web/src/wasm and apps/web/public/wasm binaries must be byte-identical'
  );

  const wasmJsText = readFileSync(wasmJsPath, 'utf8');
  assert.equal(wasmJsText.includes('import.meta'), false, 'tokizora_wasm.js must contain zero raw import.meta');

  assert.equal(wasm_version(), '0.1.0');
  const engine = new WasmEngine();
  try {
    assert.equal(engine.getVersion(), '0.1.0');
  } finally {
    engine.free();
  }
});

// 2. PST <-> JST Dual-Time Projection + DST + Quiet Hours
runTest('dual-time PST <-> JST projection & quiet hours configurations', () => {
  const call = makeItem({
    id: 'sync-call',
    title: 'Tokyo-SF Sync',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-10T16:00:00Z',
      endUtc: '2026-04-10T17:00:00Z',
    },
    syncState: 'clean',
  });
  const dinner = makeItem({
    id: 'ginza-dinner',
    title: 'Ginza Dinner',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-10T19:00:00',
      endLocal: '2026-04-10T20:30:00',
      originTz: 'Asia/Tokyo',
    },
  });

  const engine = new WasmEngine([call, dinner]);
  try {
    // America/Los_Angeles (PDT UTC-7) on 2026-04-10
    const laDay = engine.projectDay('2026-04-10', 'America/Los_Angeles');
    assertPlainJsonCompatible(laDay, 'laDay');
    assert.equal(laDay.date, '2026-04-10');
    assert.equal(laDay.viewTz, 'America/Los_Angeles');
    assert.equal(laDay.timedItems.length, 2);
    assert.equal(laDay.quietHours.hiddenItemCount, 0);
    assert.equal(laDay.quietHours.collapsed, true);

    const laCall = laDay.timedItems.find((t) => t.item.id === 'sync-call');
    const laDinner = laDay.timedItems.find((t) => t.item.id === 'ginza-dinner');
    assert.equal(laCall.startLabel, '09:00');
    assert.equal(laCall.endLabel, '10:00');
    assert.equal(laCall.startMin, 540);
    assert.equal(laCall.endMin, 600);
    assert.equal(laCall.isFloating, false);

    assert.equal(laDinner.startLabel, '19:00');
    assert.equal(laDinner.endLabel, '20:30');
    assert.equal(laDinner.startMin, 1140);
    assert.equal(laDinner.endMin, 1230);
    assert.equal(laDinner.isFloating, true);

    // Asia/Tokyo (JST UTC+9) on 2026-04-10: only pinned dinner
    const tyDay10 = engine.projectDay('2026-04-10', 'Asia/Tokyo', null);
    assertPlainJsonCompatible(tyDay10, 'tyDay10');
    assert.equal(tyDay10.timedItems.length, 1);
    assert.equal(tyDay10.timedItems[0].item.id, 'ginza-dinner');
    assert.equal(tyDay10.timedItems[0].startLabel, '19:00');
    assert.equal(tyDay10.timedItems[0].endLabel, '20:30');

    // Asia/Tokyo on 2026-04-11: call shifts to 01:00-02:00 inside collapsed quiet hours
    const tyDay11Collapsed = engine.projectDay('2026-04-11', 'Asia/Tokyo');
    assertPlainJsonCompatible(tyDay11Collapsed, 'tyDay11Collapsed');
    assert.equal(tyDay11Collapsed.quietHours.collapsed, true);
    assert.equal(tyDay11Collapsed.quietHours.hiddenItemCount, 1);

    // Partial quietHours { collapsed: false } expands 00:00-06:00 linearly
    const tyDay11Expanded = engine.projectDay('2026-04-11', 'Asia/Tokyo', { collapsed: false });
    assertPlainJsonCompatible(tyDay11Expanded, 'tyDay11Expanded');
    assert.equal(tyDay11Expanded.quietHours.collapsed, false);
    assert.equal(tyDay11Expanded.quietHours.hiddenItemCount, 1);
    assert.equal(tyDay11Expanded.quietHours.gridStartMin, 0);
    assert.equal(tyDay11Expanded.quietHours.seamPx, 0);
    assert.equal(tyDay11Expanded.quietHours.totalGridPx, 1536);
    assert.equal(tyDay11Expanded.timedItems.length, 1);
    assert.equal(tyDay11Expanded.timedItems[0].startLabel, '01:00');
    assert.equal(tyDay11Expanded.timedItems[0].endLabel, '02:00');
    assert.equal(tyDay11Expanded.timedItems[0].startMin, 60);
    assert.equal(tyDay11Expanded.timedItems[0].endMin, 120);
    assert.equal(tyDay11Expanded.timedItems[0].coreSpan.topPx, 64);

    // Custom quietHours config on projectRange
    const customQh = {
      startMin: 60,
      endMin: 360,
      collapsed: true,
      seamPx: 28,
      pxPerHour: 64,
    };
    const rangeDefault = engine.projectRange('2026-04-10', '2026-04-11', 'Asia/Tokyo');
    const rangeNull = engine.projectRange('2026-04-10', '2026-04-11', 'Asia/Tokyo', null);
    const rangeExpanded = engine.projectRange('2026-04-10', '2026-04-11', 'Asia/Tokyo', { collapsed: false });
    const rangeCustom = engine.projectRange('2026-04-10', '2026-04-11', 'Asia/Tokyo', customQh);

    assertPlainJsonCompatible(rangeDefault, 'rangeDefault');
    assertPlainJsonCompatible(rangeCustom, 'rangeCustom');
    assert.deepEqual(rangeDefault, rangeNull);
    assert.equal(rangeDefault.days.length, 2);
    assert.equal(rangeExpanded.days[1].quietHours.collapsed, false);
    assert.equal(rangeExpanded.days[1].quietHours.totalGridPx, 1536);
    assert.equal(rangeCustom.days[1].quietHours.startMin, 60);
    assert.equal(rangeCustom.days[1].quietHours.endMin, 360);
    assert.equal(rangeCustom.days[1].quietHours.seamPx, 28);
  } finally {
    engine.free();
  }
});

runTest('US DST spring-forward (2026-03-08) and fall-back (2026-11-01) in WASM jiff tzdb', () => {
  const springBefore = makeItem({
    id: 'spring-before',
    title: 'Before Spring Jump',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-03-08T09:30:00Z', // 01:30 PST
      endUtc: '2026-03-08T10:30:00Z',   // 03:30 PDT
    },
  });
  const springAfternoon = makeItem({
    id: 'spring-after',
    title: 'Spring Afternoon',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-03-08T17:00:00Z', // 10:00 PDT
      endUtc: '2026-03-08T18:00:00Z',   // 11:00 PDT
    },
  });
  const fallOverlap = makeItem({
    id: 'fall-overlap',
    title: 'Fall Back Transition',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-11-01T08:30:00Z', // 01:30 PDT
      endUtc: '2026-11-01T09:30:00Z',   // 01:30 PST (2h elapsed -> 1h elapsed? Wait: 08:30Z->09:30Z is 1h elapsed across fallback!)
    },
  });
  const fallAfternoon = makeItem({
    id: 'fall-after',
    title: 'Fall Afternoon',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-11-01T18:00:00Z', // 10:00 PST
      endUtc: '2026-11-01T19:00:00Z',   // 11:00 PST
    },
  });

  const engine = new WasmEngine([springBefore, springAfternoon, fallOverlap, fallAfternoon]);
  try {
    const springDay = engine.projectDay('2026-03-08', 'America/Los_Angeles', { collapsed: false });
    assertPlainJsonCompatible(springDay, 'springDay');
    const sb = springDay.timedItems.find((t) => t.item.id === 'spring-before');
    const sa = springDay.timedItems.find((t) => t.item.id === 'spring-after');
    assert.equal(sb.startLabel, '01:30');
    assert.equal(sb.endLabel, '03:30');
    assert.equal(sa.startLabel, '10:00');
    assert.equal(sa.endLabel, '11:00');

    const fallDay = engine.projectDay('2026-11-01', 'America/Los_Angeles', { collapsed: false });
    assertPlainJsonCompatible(fallDay, 'fallDay');
    const fo = fallDay.timedItems.find((t) => t.item.id === 'fall-overlap');
    const fa = fallDay.timedItems.find((t) => t.item.id === 'fall-after');
    assert.equal(fo.startLabel, '01:30');
    assert.equal(fo.endLabel, '01:30');
    assert.equal(fa.startLabel, '10:00');
    assert.equal(fa.endLabel, '11:00');
  } finally {
    engine.free();
  }
});

// 3. Buffers, Collision Packing & RRULE Viewport Expansion with Overrides
runTest('buffer wing collision packing and non-overlapping adjacency', () => {
  const evA = makeItem({
    id: 'ev-a',
    title: 'Session A',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-12T13:00:00',
      endLocal: '2026-04-12T14:00:00',
    },
    buffers: { prepMin: 10, travelMin: 0, recoveryMin: 15 }, // effective 12:50..14:15
  });
  const evB = makeItem({
    id: 'ev-b',
    title: 'Session B (Colliding Buffer)',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-12T14:30:00',
      endLocal: '2026-04-12T15:30:00',
    },
    buffers: { prepMin: 0, travelMin: 30, recoveryMin: 0 }, // effective 14:00..15:30
  });
  const evC = makeItem({
    id: 'ev-c',
    title: 'Session C (Exact Adjacency)',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-12T17:00:00',
      endLocal: '2026-04-12T18:00:00',
    },
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 15 }, // effective 17:00..18:15
  });
  const evD = makeItem({
    id: 'ev-d',
    title: 'Session D (Exact Adjacency)',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-12T18:45:00',
      endLocal: '2026-04-12T19:30:00',
    },
    buffers: { prepMin: 0, travelMin: 30, recoveryMin: 0 }, // effective 18:15..19:30
  });

  const engine = new WasmEngine([evA, evB, evC, evD]);
  try {
    const day = engine.projectDay('2026-04-12', 'America/Los_Angeles');
    assertPlainJsonCompatible(day, 'bufferDay');

    const a = day.timedItems.find((t) => t.item.id === 'ev-a');
    const b = day.timedItems.find((t) => t.item.id === 'ev-b');
    const c = day.timedItems.find((t) => t.item.id === 'ev-c');
    const d = day.timedItems.find((t) => t.item.id === 'ev-d');

    assert.ok(a.prepWing !== null);
    assert.ok(a.recoveryWing !== null);
    assert.equal(a.travelWing, null);
    assert.ok(b.travelWing !== null);

    assert.equal(a.hasBufferConflict, true);
    assert.equal(b.hasBufferConflict, true);
    assert.equal(a.hasCoreConflict, false);
    assert.equal(b.hasCoreConflict, false);
    assert.equal(a.columnCount, 2);
    assert.equal(b.columnCount, 2);
    assert.notEqual(a.columnIndex, b.columnIndex);

    assert.equal(c.hasBufferConflict, false);
    assert.equal(d.hasBufferConflict, false);
    assert.equal(c.columnCount, 1);
    assert.equal(d.columnCount, 1);
  } finally {
    engine.free();
  }
});

runTest('RRULE viewport expansion with cancelled and modified overrides', () => {
  const master = makeItem({
    id: 'weekly-sync',
    title: 'Weekly Sync',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-03T17:00:00Z', // Fridays 10:00 PDT
      endUtc: '2026-04-03T18:00:00Z',
    },
    rrule: 'RRULE:FREQ=WEEKLY;BYDAY=FR',
  });
  const cancelled = makeItem({
    id: 'weekly-sync-cancel-0410',
    title: 'Weekly Sync',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-10T17:00:00Z',
      endUtc: '2026-04-10T18:00:00Z',
    },
    recurrenceMasterId: 'weekly-sync',
    originalStartUtc: '2026-04-10T17:00:00.000Z',
    isCancelled: true,
  });
  const moved = makeItem({
    id: 'weekly-sync-moved-0417',
    title: 'Weekly Sync (Afternoon)',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-17T21:00:00Z', // Shifted to 14:00 PDT
      endUtc: '2026-04-17T22:00:00Z',
    },
    recurrenceMasterId: 'weekly-sync',
    originalStartUtc: '2026-04-17T17:00:00Z',
  });

  const engine = new WasmEngine([master, cancelled, moved]);
  try {
    const range = engine.projectRange('2026-04-01', '2026-04-25', 'America/Los_Angeles');
    assertPlainJsonCompatible(range, 'rruleRange');

    const byDate = new Map(range.days.map((d) => [d.date, d.timedItems]));
    assert.equal(byDate.get('2026-04-03').length, 1);
    assert.equal(byDate.get('2026-04-03')[0].startLabel, '10:00');
    assert.equal(byDate.get('2026-04-03')[0].isRecurring, true);

    assert.equal(byDate.get('2026-04-10').length, 0, '2026-04-10 cancelled override must skip instance');

    assert.equal(byDate.get('2026-04-17').length, 1);
    assert.equal(byDate.get('2026-04-17')[0].item.title, 'Weekly Sync (Afternoon)');
    assert.equal(byDate.get('2026-04-17')[0].startLabel, '14:00');
    assert.equal(byDate.get('2026-04-17')[0].endLabel, '15:00');

    assert.equal(byDate.get('2026-04-24').length, 1);
    assert.equal(byDate.get('2026-04-24')[0].startLabel, '10:00');
  } finally {
    engine.free();
  }
});

// 4. NLP Quick-Add
runTest('NLP quick-add standalone & method, partial/unicode inputs, and createItem projection', () => {
  const ref = '2026-04-06T09:00:00';
  const tz = 'America/Los_Angeles';

  const dentistStandalone = parseQuickAdd('Dentist Thu 2pm 1h +25m drive floating', ref, tz);
  assertPlainJsonCompatible(dentistStandalone, 'dentistStandalone');

  const engine = new WasmEngine();
  try {
    const dentistMethod = engine.parseQuickAdd('Dentist Thu 2pm 1h +25m drive floating', ref, tz);
    assert.deepEqual(dentistMethod, dentistStandalone);
    assert.equal(dentistMethod.draft.title, 'Dentist');
    assert.equal(dentistMethod.draft.kind, 'event');
    assert.equal(dentistMethod.draft.timeMode.kind, 'floatingLocal');
    assert.equal(dentistMethod.draft.timeMode.startLocal, '2026-04-09T14:00:00');
    assert.equal(dentistMethod.draft.timeMode.endLocal, '2026-04-09T15:00:00');
    assert.equal(dentistMethod.draft.buffers.travelMin, 25);
    assert.ok(dentistMethod.tokens.length > 0);
    assert.ok(dentistMethod.summary.length > 0);

    // Feed parsed.draft directly into applyCommand(createItem) and project
    const createRes = engine.applyCommand({ kind: 'createItem', item: dentistMethod.draft }, 1_700_000_000_000);
    assertPlainJsonCompatible(createRes, 'createFromDraft');
    const day = engine.projectDay('2026-04-09', tz);
    assert.equal(day.timedItems.length, 1);
    assert.equal(day.timedItems[0].item.title, 'Dentist');
    assert.equal(day.timedItems[0].startLabel, '14:00');
    assert.equal(day.timedItems[0].endLabel, '15:00');
    assert.ok(day.timedItems[0].travelWing !== null);

    const tbd = engine.parseQuickAdd('tbd Dinner with Sam next week', ref, tz);
    assertPlainJsonCompatible(tbd, 'nlpTbd');
    assert.equal(tbd.draft.kind, 'tbdDraft');
    assert.equal(tbd.draft.timeMode.kind, 'unscheduled');

    const task = engine.parseQuickAdd('task Finish lab report 45m tomorrow 10am', ref, tz);
    assertPlainJsonCompatible(task, 'nlpTask');
    assert.equal(task.draft.kind, 'task');
    assert.equal(task.draft.timeMode.kind, 'fixedUtc');
    const startMs = Date.parse(task.draft.timeMode.startUtc);
    const endMs = Date.parse(task.draft.timeMode.endUtc);
    assert.equal(endMs - startMs, 45 * 60 * 1000);

    for (const edgeInput of ['', '@', '東京ランチ 12:30 1h floating']) {
      const parsedEdge = parseQuickAdd(edgeInput, ref, tz);
      assertPlainJsonCompatible(parsedEdge, `nlpEdge:${edgeInput}`);
      assert.equal(typeof parsedEdge.summary, 'string');
    }
  } finally {
    engine.free();
  }
});

// 5. Commands, BulkShift, Undo/Redo, and 5-Second Sync Grace Window
runTest('commands, bulkShiftRemaining, undo/redo, and 5-second sync grace window', () => {
  const earlyEvent = makeItem({
    id: 'early',
    title: 'Morning Standup',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-10T16:00:00Z', // 09:00 PDT
      endUtc: '2026-04-10T16:30:00Z',
    },
    syncState: 'clean',
  });
  const afternoonFixed = makeItem({
    id: 'pm-fixed',
    title: 'Architecture Review',
    timeMode: {
      kind: 'fixedUtc',
      startUtc: '2026-04-10T21:00:00Z', // 14:00 PDT
      endUtc: '2026-04-10T22:00:00Z',
    },
    syncState: 'clean',
  });
  const afternoonFloating = makeItem({
    id: 'pm-floating',
    title: 'Local Errand',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-10T15:30:00',
      endLocal: '2026-04-10T16:00:00',
    },
    syncState: 'localOnly',
  });
  const completedTask = makeItem({
    id: 'pm-done-task',
    kind: 'task',
    title: 'Completed Task',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-10T16:00:00',
      endLocal: '2026-04-10T16:30:00',
    },
    isCompleted: true,
    syncState: 'clean',
  });

  const engine = new WasmEngine([earlyEvent, afternoonFixed, afternoonFloating, completedTask]);
  try {
    const initialSnapshot = engine.exportSnapshot();
    const nowMs = 1_700_000_000_000;

    // Create, update, schedule, delete
    const createdTbd = makeItem({ id: 'tbd-1', kind: 'tbdDraft', title: 'Coffee Chat' });
    engine.applyCommand({ kind: 'createItem', item: createdTbd }, nowMs);
    assert.equal(engine.listUnscheduled().length, 1);

    const updatedTbd = { ...createdTbd, title: 'Coffee Chat w/ Maya' };
    engine.applyCommand({ kind: 'updateItem', item: updatedTbd }, nowMs + 100);
    assert.equal(engine.getItem('tbd-1').title, 'Coffee Chat w/ Maya');

    // scheduleItem promotes tbdDraft -> event
    engine.applyCommand(
      {
        kind: 'scheduleItem',
        itemId: 'tbd-1',
        timeMode: {
          kind: 'floatingLocal',
          startLocal: '2026-04-11T11:00:00',
          endLocal: '2026-04-11T11:30:00',
        },
      },
      nowMs + 200
    );
    assert.equal(engine.getItem('tbd-1').kind, 'event');
    assert.equal(engine.listUnscheduled().length, 0);

    engine.applyCommand({ kind: 'deleteItem', itemId: 'tbd-1' }, nowMs + 300);
    assert.equal(engine.getItem('tbd-1'), null);
    assert.equal(engine.pendingSyncCount(), 0, 'create+delete within grace window cancels sync');
  } finally {
    engine.free();
  }

  // Separate clean engine for BulkShift + Undo/Redo + Flush lifecycle
  const shiftEngine = new WasmEngine([earlyEvent, afternoonFixed, afternoonFloating, completedTask]);
  try {
    const originalItems = shiftEngine.listItems();
    const nowMs = 1_700_000_010_000;

    // Shift events starting at or after 13:00 (780 min) by +30m
    const shiftRes = shiftEngine.bulkShiftRemaining('2026-04-10', 780, 30, 'America/Los_Angeles', nowMs);
    assertPlainJsonCompatible(shiftRes, 'shiftRes');
    assert.deepEqual(shiftRes.affectedIds.sort(), ['pm-fixed', 'pm-floating']);
    assert.equal(typeof shiftRes.pendingSyncDeadlineMs, 'number');
    assert.equal(shiftRes.pendingSyncDeadlineMs, nowMs + 5000);
    assert.equal(shiftEngine.nextSyncDeadlineMs(), nowMs + 5000);
    assert.equal(shiftRes.canUndo, true);
    assert.equal(shiftRes.canRedo, false);

    assert.equal(shiftEngine.getItem('early').timeMode.startUtc, '2026-04-10T16:00:00Z');
    assert.equal(shiftEngine.getItem('pm-done-task').timeMode.startLocal, '2026-04-10T16:00:00');
    assert.equal(shiftEngine.getItem('pm-fixed').timeMode.startUtc, '2026-04-10T21:30:00Z');
    assert.equal(shiftEngine.getItem('pm-fixed').syncState, 'pendingPush');
    assert.equal(shiftEngine.getItem('pm-floating').timeMode.startLocal, '2026-04-10T16:00:00');
    assert.equal(shiftEngine.getItem('pm-floating').syncState, 'localOnly');

    // Undo within 5s grace window
    const undoRes = shiftEngine.undo(nowMs + 2000);
    assertPlainJsonCompatible(undoRes, 'undoRes');
    assert.deepEqual(shiftEngine.listItems(), originalItems);
    assert.equal(undoRes.pendingSyncCount, 0);
    assert.equal(undoRes.pendingSyncDeadlineMs, null);
    assert.equal(shiftEngine.pendingSyncCount(), 0);
    assert.equal(shiftEngine.nextSyncDeadlineMs(), undefined);
    assert.deepEqual(shiftEngine.pendingSyncOperations(), []);

    // Redo re-arms sync deadline
    const redoRes = shiftEngine.redo(nowMs + 3000);
    assertPlainJsonCompatible(redoRes, 'redoRes');
    assert.equal(redoRes.pendingSyncDeadlineMs, nowMs + 8000);
    assert.equal(shiftEngine.nextSyncDeadlineMs(), nowMs + 8000);
    // Only the synced event: a local-only one never enters the queue.
    assert.equal(shiftEngine.pendingSyncOperations().length, 1);
    assertPlainJsonCompatible(shiftEngine.pendingSyncOperations(), 'pendingOps');

    // Flush 1ms early -> []
    const earlyFlush = shiftEngine.flushDueSync(nowMs + 7999);
    assert.deepEqual(earlyFlush, []);
    assert.equal(shiftEngine.pendingSyncCount(), 1);

    // Flush at deadline -> returns due upsert ops, transitions pendingPush -> clean, preserves localOnly
    const dueFlush = shiftEngine.flushDueSync(nowMs + 8000);
    assertPlainJsonCompatible(dueFlush, 'dueFlush');
    assert.equal(dueFlush.length, 1);
    for (const op of dueFlush) {
      assert.equal(op.kind, 'upsert');
      assert.equal(op.deadlineMs, nowMs + 8000);
      assert.ok(op.item !== null);
    }
    assert.equal(shiftEngine.getItem('pm-fixed').syncState, 'clean');
    assert.equal(shiftEngine.getItem('pm-floating').syncState, 'localOnly');
    assert.equal(shiftEngine.pendingSyncCount(), 0);
    assert.equal(shiftEngine.nextSyncDeadlineMs(), undefined);

    // Omitted / null nowMs uses js_sys::Date::now()
    const before = Date.now();
    const autoTimeRes = shiftEngine.applyCommand(
      { kind: 'createItem', item: makeItem({ id: 'auto-now', title: 'Auto Now', syncState: 'clean' }) },
      undefined
    );
    const after = Date.now();
    assert.equal(typeof autoTimeRes.pendingSyncDeadlineMs, 'number');
    assert.ok(
      autoTimeRes.pendingSyncDeadlineMs >= before + 4000 && autoTimeRes.pendingSyncDeadlineMs <= after + 6000,
      `Expected deadline near Date.now()+5000, got ${autoTimeRes.pendingSyncDeadlineMs}`
    );

    const nullNowUndo = shiftEngine.undo(null);
    assert.equal(nullNowUndo.pendingSyncDeadlineMs, null);
  } finally {
    shiftEngine.free();
  }
});

// 6. Snapshot Round-Trip, Constructor Variants & Return Shape Checks (.d.ts accuracy)
runTest('snapshot round-trip, constructor variants, and .d.ts return shapes', () => {
  const empty1 = new WasmEngine();
  const empty2 = new WasmEngine(null);
  try {
    assert.deepEqual(empty1.listItems(), []);
    assert.deepEqual(empty2.listItems(), []);
    assert.equal(empty1.getItem('missing'), null);
    assert.equal(empty1.undo(1000), null);
    assert.equal(empty1.redo(1000), null);
    assert.equal(empty1.nextSyncDeadlineMs(), undefined);
  } finally {
    empty1.free();
    empty2.free();
  }

  const richItem = makeItem({
    id: 'rich-1',
    calendarId: 'work',
    externalId: 'gcal-123',
    icalUid: 'uid-123@tokizora',
    kind: 'task',
    title: 'Pack Passport',
    notes: 'Check expiration',
    location: 'Home',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-04-15T08:00:00',
      endLocal: '2026-04-15T08:30:00',
      originTz: 'America/Los_Angeles',
    },
    buffers: { prepMin: 5, travelMin: 15, recoveryMin: 5 },
    checklist: [{ id: 'c1', label: 'Passport', done: true }],
    colorHex: '#64D2C5',
    syncState: 'clean',
  });

  const src = new WasmEngine([richItem]);
  try {
    const snapObj = src.exportSnapshot();
    assertPlainJsonCompatible(snapObj, 'snapObj');
    const snapJson = src.exportSnapshotJson();
    assert.equal(typeof snapJson, 'string');

    const fromObj = WasmEngine.fromSnapshot(snapObj);
    const fromJson = WasmEngine.fromSnapshot(snapJson);
    try {
      assert.deepEqual(fromObj.listItems(), [richItem]);
      assert.deepEqual(fromJson.listItems(), [richItem]);
    } finally {
      fromObj.free();
      fromJson.free();
    }
  } finally {
    src.free();
  }
});

// 7. Adversarial Error Handling & Boundary Edge Cases
runTest('adversarial error handling and boundary edge cases', () => {
  const engine = new WasmEngine([
    makeItem({
      id: 'existing-1',
      title: 'Existing',
      timeMode: { kind: 'fixedUtc', startUtc: '2026-04-10T10:00:00Z', endUtc: '2026-04-10T11:00:00Z' },
    }),
  ]);
  try {
    assertWasmError(() => engine.projectDay('2026-04-10', 'Mars/Olympus_Mons'), 'invalidTimeZone', 'invalid timezone');
    assertWasmError(() => engine.projectDay('2026-02-30', 'UTC'), 'invalidDate', 'invalid date');
    assertWasmError(
      () => engine.projectRange('2026-04-15', '2026-04-10', 'UTC'),
      'invalidTimeRange',
      'end precedes start'
    );
    assertWasmError(
      () => engine.applyCommand({ kind: 'deleteItem', itemId: 'does-not-exist' }, 1000),
      'itemNotFound',
      'missing item'
    );

    // Duplicate ID & empty ID
    assertWasmError(
      () =>
        engine.applyCommand(
          {
            kind: 'createItem',
            item: makeItem({ id: 'existing-1', title: 'Dup' }),
          },
          1000
        ),
      'invalidCommand',
      'duplicate ID'
    );
    assertWasmError(
      () =>
        engine.applyCommand(
          {
            kind: 'createItem',
            item: makeItem({ id: '', title: 'Empty ID' }),
          },
          1000
        ),
      'invalidCommand',
      'empty ID'
    );

    // Invalid nowMs values
    for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 100]) {
      assertWasmError(
        () => engine.applyCommand({ kind: 'deleteItem', itemId: 'existing-1' }, badNow),
        'invalidCommand',
        `bad nowMs=${badNow}`
      );
    }

    // Invalid RRULE on create
    assertWasmError(
      () =>
        engine.applyCommand(
          {
            kind: 'createItem',
            item: makeItem({
              id: 'bad-rrule',
              title: 'Bad RRULE',
              timeMode: { kind: 'fixedUtc', startUtc: '2026-04-10T10:00:00Z', endUtc: '2026-04-10T11:00:00Z' },
              rrule: 'FREQ=HOURLY',
            }),
          },
          1000
        ),
      'invalidRecurrenceRule',
      'invalid RRULE'
    );

    // Malformed command / quietHours / bulkShift numeric args
    assertWasmError(() => engine.applyCommand({ kind: 'unknownCommand' }, 1000), 'invalidArgument', 'malformed command');
    assertWasmError(() => engine.applyCommand([], 1000), 'invalidArgument', 'array command');
    assertWasmError(() => engine.projectDay('2026-04-10', 'UTC', 42), 'invalidArgument', 'malformed quietHours number');
    assertWasmError(() => engine.projectDay('2026-04-10', 'UTC', []), 'invalidArgument', 'array quietHours');
    assertWasmError(
      () => engine.projectDay('2026-04-10', 'UTC', { startMin: -5 }),
      'invalidArgument',
      'negative quietHours.startMin'
    );

    assertWasmError(
      () => engine.bulkShiftRemaining('2026-04-10', -1, 30, 'UTC', 1000),
      'invalidArgument',
      'negative after_minute'
    );
    assertWasmError(
      () => engine.bulkShiftRemaining('2026-04-10', Number.NaN, 30, 'UTC', 1000),
      'invalidArgument',
      'NaN after_minute'
    );
    assertWasmError(
      () => engine.bulkShiftRemaining('2026-04-10', 600, Number.NaN, 'UTC', 1000),
      'invalidArgument',
      'NaN delta_min'
    );
    assertWasmError(
      () => engine.bulkShiftRemaining('2026-04-10', 600, 1e20, 'UTC', 1000),
      'invalidArgument',
      'overflow delta_min'
    );

    // Constructor & fromSnapshot validation
    assertWasmError(() => new WasmEngine(42), 'invalidArgument', 'new WasmEngine(42)');
    assertWasmError(() => new WasmEngine({}), 'invalidArgument', 'new WasmEngine({})');
    assertWasmError(() => WasmEngine.fromSnapshot(null), 'invalidArgument', 'fromSnapshot(null)');
    assertWasmError(() => WasmEngine.fromSnapshot(undefined), 'invalidArgument', 'fromSnapshot(undefined)');
    assertWasmError(() => WasmEngine.fromSnapshot(42), 'invalidArgument', 'fromSnapshot(42)');
    assertWasmError(() => WasmEngine.fromSnapshot([]), 'invalidArgument', 'fromSnapshot([])');
    assertWasmError(() => WasmEngine.fromSnapshot('{bad'), 'serializationError', 'fromSnapshot("{bad")');
  } finally {
    engine.free();
  }
});

console.log(`\nAll ${passed} WASM Node integration tests passed!`);
