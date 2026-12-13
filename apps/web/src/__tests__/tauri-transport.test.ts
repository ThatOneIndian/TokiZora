import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CORE_BRIDGE_TRANSPORT_METHODS,
  DEFAULT_PREFERENCES,
  SYNC_FLUSHED_EVENT,
  TauriCoreTransport,
  WasmCoreTransport,
  createMemoryStorage,
  initWasm,
  isTauriRuntime,
  normalizeTauriError,
  type CalendarItem,
  type Command,
  type PendingSyncOperation,
  type TauriInvokeFn,
  type TauriListenFn,
} from '../bridge';
import { MONDAY_24H } from './fixtures/locale';

const WASM_PATH = resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm');

beforeAll(async () => {
  await initWasm({ wasmBytes: readFileSync(WASM_PATH) });
});

function sampleItem(id = 'evt-1'): CalendarItem {
  return {
    id,
    calendarId: 'local',
    externalId: null,
    icalUid: null,
    kind: 'event',
    title: 'Kyoto Tea Ceremony',
    notes: '',
    location: 'Gion, Kyoto',
    timeMode: {
      kind: 'floatingLocal',
      startLocal: '2026-12-10T14:00:00',
      endLocal: '2026-12-10T15:00:00',
      originTz: 'Asia/Tokyo',
    },
    buffers: { prepMin: 10, travelMin: 20, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: '#64D2C5',
    syncState: 'localOnly',
  };
}

describe('TauriCoreTransport', () => {
  it('detects non-Tauri runtime in Node/Vitest', () => {
    expect(isTauriRuntime()).toBe(false);
  });

  it('implements every method in CORE_BRIDGE_TRANSPORT_METHODS and maps to exact tokizora_* IPC commands', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const invokeFn: TauriInvokeFn = async <T,>(
      cmd: string,
      args?: Record<string, unknown>,
    ): Promise<T> => {
      calls.push({ cmd, args });
      if (cmd === 'tokizora_next_sync_deadline_ms') {
        return null as unknown as T;
      }
      return {} as T;
    };

    const transport = new TauriCoreTransport({ invokeFn });

    for (const method of CORE_BRIDGE_TRANSPORT_METHODS) {
      expect(typeof transport[method]).toBe('function');
    }

    await transport.getVersion();
    await transport.projectDay('2026-12-10', 'Asia/Tokyo', null);
    await transport.projectRange('2026-12-08', '2026-12-14', 'Asia/Tokyo');
    await transport.listItems();
    await transport.listUnscheduled();
    await transport.listLayers();
    await transport.getEnginePreferences();
    await transport.getItem('evt-1');
    await transport.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-08T09:00:00',
      'America/Los_Angeles',
    );
    await transport.applyCommand({ kind: 'createItem', item: sampleItem() }, 1000);
    await transport.bulkShiftRemaining('2026-12-10', 540, 30, 'Asia/Tokyo', 2000);
    await transport.importIcs('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { calendarName: 'Trip' }, 2500);
    await transport.undo(3000);
    await transport.redo(4000);
    await transport.canUndo();
    await transport.canRedo();
    await transport.pendingSyncCount();
    await transport.pendingSyncOperations();
    const deadline = await transport.nextSyncDeadlineMs();
    expect(deadline).toBeUndefined();
    await transport.flushDueSync(9000);
    await transport.exportSnapshot();
    await transport.exportSnapshotJson();
    await transport.getPreferences();
    await transport.updatePreferences({ theme: 'asazora', viewTz: 'Asia/Tokyo' });
    await transport.resetDemoData([sampleItem()]);
    await transport.restoreBackup('{}', 'Asia/Tokyo', 5000);
    await transport.replacedBackup();
    await transport.dispose();

    expect(calls.map((c) => c.cmd)).toEqual([
      'tokizora_version',
      'tokizora_project_day',
      'tokizora_project_range',
      'tokizora_list_items',
      'tokizora_list_unscheduled',
      'tokizora_list_layers',
      'tokizora_get_engine_preferences',
      'tokizora_get_item',
      'tokizora_parse_quick_add',
      'tokizora_apply_command',
      'tokizora_bulk_shift_remaining',
      'tokizora_import_ics',
      'tokizora_undo',
      'tokizora_redo',
      'tokizora_can_undo',
      'tokizora_can_redo',
      'tokizora_pending_sync_count',
      'tokizora_pending_sync_operations',
      'tokizora_next_sync_deadline_ms',
      'tokizora_flush_due_sync',
      'tokizora_export_snapshot',
      'tokizora_export_snapshot_json',
      'tokizora_get_preferences',
      'tokizora_update_preferences',
      'tokizora_reset_engine',
      'tokizora_restore_backup',
      'tokizora_replaced_backup',
    ]);

    expect(calls[calls.length - 2].args).toEqual({ text: '{}', viewTz: 'Asia/Tokyo', nowMs: 5000 });

    // Verify camelCase argument keys match Tauri v2 command parameter names
    expect(calls[1].args).toEqual({
      dateStr: '2026-12-10',
      viewTz: 'Asia/Tokyo',
      quietHours: null,
      includeHiddenLayers: false,
    });
    expect(calls[10].args).toEqual({
      dateStr: '2026-12-10',
      afterMinute: 540,
      deltaMin: 30,
      viewTz: 'Asia/Tokyo',
      nowMs: 2000,
    });
    expect(calls[11].args).toEqual({
      icsText: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
      options: { calendarName: 'Trip' },
      nowMs: 2500,
    });
    expect(calls[23].args).toEqual({
      patch: { theme: 'asazora', viewTz: 'Asia/Tokyo' },
    });

    // Calls after dispose reject
    await expect(transport.getVersion()).rejects.toThrow(/disposed/i);
  });

  it('normalizes structured DesktopError objects and plain-string Tauri rejections', async () => {
    const structured = normalizeTauriError({
      kind: 'invalidTimeZone',
      message: 'unknown timezone Mars/Olympus',
    });
    expect(structured).toBeInstanceOf(Error);
    expect(structured.kind).toBe('invalidTimeZone');
    expect(structured.message).toContain('Mars/Olympus');

    const stringErr = normalizeTauriError(
      'invalid args `afterMinute`: expected i32',
    );
    expect(stringErr).toBeInstanceOf(Error);
    expect(stringErr.kind).toBe('invalidArgument');

    const transport = new TauriCoreTransport({
      invokeFn: async () => {
        throw { kind: 'itemNotFound', message: 'item missing-1 not found' };
      },
    });
    await expect(transport.getItem('missing-1')).rejects.toMatchObject({
      kind: 'itemNotFound',
      message: 'item missing-1 not found',
    });
  });

  it('subscribes to tokizora://sync-flushed and cleans up on dispose', async () => {
    let capturedHandler:
      | ((event: { payload: PendingSyncOperation[] }) => void)
      | null = null;
    const unlistenSpy = vi.fn();

    const listenFn: TauriListenFn = async <T,>(
      event: string,
      handler: (ev: { payload: T }) => void,
    ) => {
      expect(event).toBe(SYNC_FLUSHED_EVENT);
      capturedHandler = handler as unknown as (ev: {
        payload: PendingSyncOperation[];
      }) => void;
      return unlistenSpy;
    };

    const transport = new TauriCoreTransport({
      invokeFn: async () => ({}) as never,
      listenFn,
    });

    const received: PendingSyncOperation[][] = [];
    await transport.onSyncFlushed((ops) => {
      received.push(ops);
    });

    expect(capturedHandler).not.toBeNull();
    capturedHandler!({
      payload: [
        {
          itemId: 'evt-1',
          kind: 'upsert',
          item: sampleItem(),
          deadlineMs: 6000,
        },
      ],
    });
    expect(received).toHaveLength(1);
    expect(received[0][0].itemId).toBe('evt-1');

    await transport.dispose();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it('matches WasmCoreTransport contract-parity sequence identically', async () => {
    const wasm = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      storage: createMemoryStorage(),
      seedItems: [],
      defaultPreferences: DEFAULT_PREFERENCES,
    });

    // Wire a mock Tauri IPC router directly to a second WasmCoreTransport instance
    const backend = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      storage: createMemoryStorage(),
      seedItems: [],
      defaultPreferences: DEFAULT_PREFERENCES,
    });

    const invokeFn: TauriInvokeFn = async <T,>(
      cmd: string,
      args?: Record<string, unknown>,
    ): Promise<T> => {
      switch (cmd) {
        case 'tokizora_parse_quick_add':
          return backend.parseQuickAdd(
            args!.input as string,
            args!.referenceLocal as string,
            args!.viewTz as string,
          ) as unknown as T;
        case 'tokizora_apply_command':
          return backend.applyCommand(
            args!.command as Command,
            (args!.nowMs as number | null) ?? undefined,
          ) as unknown as T;
        case 'tokizora_bulk_shift_remaining':
          return backend.bulkShiftRemaining(
            args!.dateStr as string,
            args!.afterMinute as number,
            args!.deltaMin as number,
            args!.viewTz as string,
            (args!.nowMs as number | null) ?? undefined,
          ) as unknown as T;
        case 'tokizora_undo':
          return backend.undo(
            (args!.nowMs as number | null) ?? undefined,
          ) as unknown as T;
        case 'tokizora_redo':
          return backend.redo(
            (args!.nowMs as number | null) ?? undefined,
          ) as unknown as T;
        case 'tokizora_flush_due_sync':
          return backend.flushDueSync(
            (args!.nowMs as number | null) ?? undefined,
          ) as unknown as T;
        case 'tokizora_export_snapshot_json':
          return backend.exportSnapshotJson() as unknown as T;
        default:
          throw new Error(`Unhandled mock command ${cmd}`);
      }
    };

    const tauri = new TauriCoreTransport({ invokeFn });

    const parsedWasm = wasm.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-08T09:00:00',
      'America/Los_Angeles',
    );
    const parsedTauri = await tauri.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-08T09:00:00',
      'America/Los_Angeles',
    );
    expect(parsedTauri).toEqual(parsedWasm);

    const c1Wasm = wasm.applyCommand(
      { kind: 'createItem', item: parsedWasm.draft },
      1000,
    );
    const c1Tauri = await tauri.applyCommand(
      { kind: 'createItem', item: parsedTauri.draft },
      1000,
    );
    expect(c1Tauri).toEqual(c1Wasm);

    const sWasm = wasm.bulkShiftRemaining(
      '2026-12-10',
      0,
      30,
      'America/Los_Angeles',
      2000,
    );
    const sTauri = await tauri.bulkShiftRemaining(
      '2026-12-10',
      0,
      30,
      'America/Los_Angeles',
      2000,
    );
    expect(sTauri).toEqual(sWasm);

    expect(await tauri.undo(3000)).toEqual(wasm.undo(3000));
    expect(await tauri.redo(4000)).toEqual(wasm.redo(4000));
    expect(await tauri.flushDueSync(20000)).toEqual(wasm.flushDueSync(20000));
    expect(await tauri.exportSnapshotJson()).toEqual(wasm.exportSnapshotJson());

    await tauri.dispose();
    backend.dispose();
    wasm.dispose();
  });
});
