import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  Backup,
  BackupSummary,
  RestoredBackup,
  CalendarItem,
  Command,
  CoreErrorKind,
  DeviceLocale,
  EngineMutationResult,
  EnginePreferences,
  HolidayCalendar,
  EngineRequest,
  ExportIcsOptions,
  FindTimeOptions,
  TripPlan,
  OpenTime,
  IcsExport,
  EngineSnapshot,
  ImportIcsOptions,
  ImportIcsSummary,
  Layer,
  ParsedQuickAdd,
  PendingSyncOperation,
  ProjectedDay,
  ProjectedRange,
  QuietHoursConfig,
  SearchHit,
  TimeAdjustment,
  TimeMode,
  TravelApplyResult,
  TravelEstimate,
  TravelRequest,
  TravelState,
  TokizoraWasmError,
} from '../wasm/tokizora_wasm';
import { createDemoSeed } from '../data/seed';
import { readDeviceLocale } from '../utils/deviceLocale';
import type { AskMethod, AskRequest, EngineAnswers } from './ask';
import type { AsyncCoreBridgeTransport, ReplacedBackup } from './CoreBridgeTransport';
import type { UserPreferences } from './preferences';

export const SYNC_FLUSHED_EVENT = 'tokizora://sync-flushed';

export type TauriInvokeFn = <T>(
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export type TauriListenFn = <T>(
  event: string,
  handler: (event: { payload: T }) => void,
) => Promise<UnlistenFn>;

export interface TauriCoreTransportOptions {
  /** Override Tauri's `invoke` (used by unit tests). */
  invokeFn?: TauriInvokeFn;
  /** Override Tauri's `listen` (used by unit tests). */
  listenFn?: TauriListenFn;
  /** Default seed factory used when `resetDemoData()` is called without items. */
  seedItems?: CalendarItem[];
  /** What this web view says about weeks and the clock; the Mac host asks macOS itself. */
  readLocale?: () => DeviceLocale;
}

export interface TokizoraIpcError extends Error {
  kind: CoreErrorKind;
}

const VALID_ERROR_KINDS: ReadonlySet<string> = new Set<CoreErrorKind>([
  'invalidTimeZone',
  'invalidTimestamp',
  'invalidDateTime',
  'invalidDate',
  'invalidTimeRange',
  'invalidRecurrenceRule',
  'itemNotFound',
  'invalidCommand',
  'parseError',
  'serializationError',
  'invalidIcs',
  'layerReadOnly',
  'layerNotFound',
  'invalidLayer',
  'seriesDaysFixed',
  'invalidBackup',
  'invalidArgument',
]);

/**
 * Returns true when running inside a Tauri v2 desktop WebView.
 * Safe in Node/Vitest/browser environments where `window` may be undefined.
 */
export function isTauriRuntime(): boolean {
  try {
    return isTauri();
  } catch {
    return (
      typeof window !== 'undefined' &&
      '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>)
    );
  }
}

/**
 * Normalizes a Tauri IPC rejection into an `Error` carrying `.kind: CoreErrorKind`,
 * matching the `TokizoraWasmError` contract from `crates/tokizora-wasm`.
 */
export function normalizeTauriError(raw: unknown): TokizoraIpcError {
  if (raw && typeof raw === 'object' && 'kind' in raw && 'message' in raw) {
    const candidate = raw as Partial<TokizoraWasmError>;
    const kind: CoreErrorKind =
      typeof candidate.kind === 'string' && VALID_ERROR_KINDS.has(candidate.kind)
        ? (candidate.kind as CoreErrorKind)
        : 'serializationError';
    const message =
      typeof candidate.message === 'string'
        ? candidate.message
        : 'Unknown desktop engine error';
    const err = new Error(message) as TokizoraIpcError;
    err.name = 'TokizoraIpcError';
    err.kind = kind;
    return err;
  }

  if (typeof raw === 'string') {
    const err = new Error(raw) as TokizoraIpcError;
    err.name = 'TokizoraIpcError';
    err.kind = 'invalidArgument';
    return err;
  }

  if (raw instanceof Error) {
    const err = raw as TokizoraIpcError;
    if (!err.kind || !VALID_ERROR_KINDS.has(err.kind)) {
      err.kind = 'serializationError';
    }
    return err;
  }

  const err = new Error(String(raw)) as TokizoraIpcError;
  err.name = 'TokizoraIpcError';
  err.kind = 'serializationError';
  return err;
}

/**
 * Tauri v2 desktop transport: routes the coarse-grained `CoreBridgeTransport`
 * calls to `apps/desktop/src-tauri` IPC commands (`tokizora_*`), backed by
 * `tokizora-core` in-process and WAL SQLite persistence.
 */
export class TauriCoreTransport implements AsyncCoreBridgeTransport {
  private readonly invokeFn: TauriInvokeFn;
  private readonly listenFn: TauriListenFn;
  private readonly defaultSeedItems?: CalendarItem[];
  private readonly readLocale: () => DeviceLocale;
  private readonly unlisteners: UnlistenFn[] = [];
  private disposed = false;

  constructor(options?: TauriCoreTransportOptions) {
    this.invokeFn =
      options?.invokeFn ??
      ((cmd, args) => invoke(cmd, args));
    this.listenFn =
      options?.listenFn ??
      ((event, handler) => listen(event, handler));
    this.defaultSeedItems = options?.seedItems;
    this.readLocale = options?.readLocale ?? readDeviceLocale;
  }

  private async call<T>(
    cmd: string,
    args?: Record<string, unknown>,
  ): Promise<T> {
    if (this.disposed) {
      throw new Error('TauriCoreTransport has been disposed');
    }
    try {
      return args === undefined
        ? await this.invokeFn<T>(cmd)
        : await this.invokeFn<T>(cmd, args);
    } catch (err) {
      throw normalizeTauriError(err);
    }
  }

  /**
   * Subscribes to `tokizora://sync-flushed` emitted by the Rust 5-second debounce task.
   */
  async onSyncFlushed(
    listener: (ops: PendingSyncOperation[]) => void,
  ): Promise<UnlistenFn> {
    const unlisten = await this.listenFn<PendingSyncOperation[]>(
      SYNC_FLUSHED_EVENT,
      (event) => {
        listener(event.payload);
      },
    );
    this.unlisteners.push(unlisten);
    return () => {
      const idx = this.unlisteners.indexOf(unlisten);
      if (idx >= 0) {
        this.unlisteners.splice(idx, 1);
      }
      unlisten();
    };
  }

  // Reads
  getVersion(): Promise<string> {
    return this.call<string>('tokizora_version');
  }

  projectDay(
    dateStr: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): Promise<ProjectedDay> {
    return this.call<ProjectedDay>('tokizora_project_day', {
      dateStr,
      viewTz,
      quietHours: quietHours ?? null,
      includeHiddenLayers: includeHiddenLayers ?? false,
    });
  }

  projectRange(
    startDate: string,
    endDate: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): Promise<ProjectedRange> {
    return this.call<ProjectedRange>('tokizora_project_range', {
      startDate,
      endDate,
      viewTz,
      quietHours: quietHours ?? null,
      includeHiddenLayers: includeHiddenLayers ?? false,
    });
  }

  projectMonth(
    month: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): Promise<ProjectedRange> {
    return this.request({
      method: 'projectMonth',
      month,
      viewTz,
      quietHours: quietHours ?? null,
      includeHiddenLayers: includeHiddenLayers ?? false,
    });
  }

  /** The host keeps the locale across engine replacements; on a Mac it reads macOS, not this page. */
  syncDeviceLocale(): Promise<DeviceLocale> {
    return this.call<DeviceLocale>('tokizora_sync_device_locale', { pageLocale: this.readLocale() });
  }

  listHolidayCalendars(): Promise<HolidayCalendar[]> {
    return this.request({ method: 'listHolidayCalendars' });
  }

  listLayers(): Promise<Layer[]> {
    return this.call<Layer[]>('tokizora_list_layers');
  }

  getEnginePreferences(): Promise<EnginePreferences> {
    return this.call<EnginePreferences>('tokizora_get_engine_preferences');
  }

  getTravelState(): Promise<TravelState> {
    return this.call<TravelState>('tokizora_get_travel_state');
  }

  planTravelRequests(
    startDate: string,
    endDate: string,
    viewTz: string,
    nowMs?: number,
    forceItemId?: string,
  ): Promise<TravelRequest[]> {
    return this.call<TravelRequest[]>('tokizora_plan_travel_requests', {
      startDate,
      endDate,
      viewTz,
      nowMs: nowMs ?? null,
      ...(forceItemId ? { forceItemId } : {}),
    });
  }

  applyTravelEstimates(
    estimates: TravelEstimate[],
    recordHistory?: boolean,
    nowMs?: number,
  ): Promise<TravelApplyResult> {
    return this.call<TravelApplyResult>('tokizora_apply_travel_estimates', {
      estimates,
      recordHistory: recordHistory ?? false,
      nowMs: nowMs ?? null,
    });
  }

  listItems(): Promise<CalendarItem[]> {
    return this.call<CalendarItem[]>('tokizora_list_items');
  }

  listUnscheduled(): Promise<CalendarItem[]> {
    return this.call<CalendarItem[]>('tokizora_list_unscheduled');
  }

  getItem(itemId: string): Promise<CalendarItem | null> {
    return this.call<CalendarItem | null>('tokizora_get_item', { itemId });
  }

  parseQuickAdd(
    input: string,
    referenceLocal: string,
    viewTz: string,
  ): Promise<ParsedQuickAdd> {
    return this.call<ParsedQuickAdd>('tokizora_parse_quick_add', {
      input,
      referenceLocal,
      viewTz,
    });
  }

  private async request<T>(request: EngineRequest, nowMs?: number): Promise<T> {
    const json = await this.call<string>('tokizora_dispatch_json', {
      requestJson: JSON.stringify(request),
      nowMs: nowMs ?? null,
    });
    return JSON.parse(json) as T;
  }

  ask<M extends AskMethod>(request: AskRequest<M>, nowMs?: number): Promise<EngineAnswers[M]> {
    return this.request(request, nowMs);
  }

  exportIcs(options: ExportIcsOptions, viewTz: string, nowMs?: number): Promise<IcsExport> {
    return this.request({ method: 'exportIcs', options, viewTz }, nowMs);
  }

  findTime(options: FindTimeOptions, viewTz: string, nowMs?: number): Promise<OpenTime[]> {
    return this.request({ method: 'findTime', options, viewTz }, nowMs);
  }

  tripPlan(id: string, viewTz: string, nowMs?: number): Promise<TripPlan> {
    return this.request({ method: 'tripPlan', id, viewTz }, nowMs);
  }

  duplicateItem(item: CalendarItem, newId: string): Promise<CalendarItem> {
    return this.request({ method: 'duplicateItem', item, newId });
  }

  searchItems(query: string, viewTz: string, nowMs?: number): Promise<SearchHit[]> {
    return this.request({ method: 'searchItems', query, viewTz }, nowMs);
  }

  adjustTime(timeMode: TimeMode, viewTz: string, by: TimeAdjustment): Promise<TimeMode> {
    return this.request({ method: 'adjustTime', timeMode, viewTz, ...by });
  }

  exportBackup(viewTz: string, nowMs?: number): Promise<Backup> {
    return this.request({ method: 'exportBackup', viewTz }, nowMs);
  }

  inspectBackup(text: string, viewTz: string): Promise<BackupSummary> {
    return this.request({ method: 'inspectBackup', text, viewTz });
  }

  /** The host keeps what is replaced in a file and swaps the database in one transaction. */
  restoreBackup(text: string, viewTz: string, nowMs?: number): Promise<RestoredBackup> {
    return this.call<RestoredBackup>('tokizora_restore_backup', { text, viewTz, nowMs: nowMs ?? null });
  }

  replacedBackup(): Promise<ReplacedBackup | null> {
    return this.call<ReplacedBackup | null>('tokizora_replaced_backup');
  }

  // Mutations
  applyCommand(
    command: Command,
    nowMs?: number,
  ): Promise<EngineMutationResult> {
    return this.call<EngineMutationResult>('tokizora_apply_command', {
      command,
      nowMs: nowMs ?? null,
    });
  }

  bulkShiftRemaining(
    dateStr: string,
    afterMinute: number,
    deltaMin: number,
    viewTz: string,
    nowMs?: number,
  ): Promise<EngineMutationResult> {
    return this.call<EngineMutationResult>('tokizora_bulk_shift_remaining', {
      dateStr,
      afterMinute,
      deltaMin,
      viewTz,
      nowMs: nowMs ?? null,
    });
  }

  importIcs(
    text: string,
    options?: ImportIcsOptions | null,
    nowMs?: number,
  ): Promise<ImportIcsSummary> {
    return this.call<ImportIcsSummary>('tokizora_import_ics', {
      icsText: text,
      options: options ?? null,
      nowMs: nowMs ?? null,
    });
  }

  undo(nowMs?: number): Promise<EngineMutationResult | null> {
    return this.call<EngineMutationResult | null>('tokizora_undo', {
      nowMs: nowMs ?? null,
    });
  }

  redo(nowMs?: number): Promise<EngineMutationResult | null> {
    return this.call<EngineMutationResult | null>('tokizora_redo', {
      nowMs: nowMs ?? null,
    });
  }

  // History + sync-debounce state
  canUndo(): Promise<boolean> {
    return this.call<boolean>('tokizora_can_undo');
  }

  canRedo(): Promise<boolean> {
    return this.call<boolean>('tokizora_can_redo');
  }

  pendingSyncCount(): Promise<number> {
    return this.call<number>('tokizora_pending_sync_count');
  }

  pendingSyncOperations(): Promise<PendingSyncOperation[]> {
    return this.call<PendingSyncOperation[]>(
      'tokizora_pending_sync_operations',
    );
  }

  async nextSyncDeadlineMs(): Promise<number | undefined> {
    const deadline = await this.call<number | null>(
      'tokizora_next_sync_deadline_ms',
    );
    return deadline === null ? undefined : deadline;
  }

  flushDueSync(nowMs?: number): Promise<PendingSyncOperation[]> {
    return this.call<PendingSyncOperation[]>('tokizora_flush_due_sync', {
      nowMs: nowMs ?? null,
    });
  }

  // Snapshots
  exportSnapshot(): Promise<EngineSnapshot> {
    return this.call<EngineSnapshot>('tokizora_export_snapshot');
  }

  async reloadFromSnapshot(): Promise<void> {
    const snapshot = await this.call<string>('tokizora_export_snapshot_json');
    await this.call('tokizora_load_snapshot', { snapshot, nowMs: null });
  }

  exportSnapshotJson(): Promise<string> {
    return this.call<string>('tokizora_export_snapshot_json');
  }

  // Lifecycle + preferences
  getPreferences(): Promise<UserPreferences> {
    return this.call<UserPreferences>('tokizora_get_preferences');
  }

  updatePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    return this.call<UserPreferences>('tokizora_update_preferences', {
      patch,
    });
  }

  resetDemoData(seedItems?: CalendarItem[]): Promise<CalendarItem[]> {
    const initialItems = seedItems ?? this.defaultSeedItems ?? createDemoSeed();
    return this.call<CalendarItem[]>('tokizora_reset_engine', {
      initialItems,
    });
  }

  dispose(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    this.disposed = true;
    while (this.unlisteners.length > 0) {
      const fn = this.unlisteners.pop();
      try {
        fn?.();
      } catch {
        // Ignore unlisten cleanup failures during unmount
      }
    }
    return Promise.resolve();
  }
}
