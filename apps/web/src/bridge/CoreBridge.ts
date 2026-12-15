import type {
  Backup,
  BackupSummary,
  RestoredBackup,
  Buffers,
  CalendarItem,
  ChecklistItem,
  Command,
  CoreErrorKind,
  DeviceLocale,
  EnginePreferences,
  HolidayCalendar,
  HolidayCountry,
  EngineMutationResult,
  EngineSnapshot,
  ImportIcsOptions,
  ImportIcsSummary,
  ImportSource,
  ImportWarning,
  ItemKind,
  Layer,
  LayerMember,
  LayerRole,
  LayerSharing,
  LayerSubscription,
  LayoutSpan,
  ParsedQuickAdd,
  ParsedToken,
  ParsedTokenKind,
  PendingSyncOperation,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
  QuietHoursConfig,
  QuietHoursSummary,
  RecurrenceTzMode,
  ExportIcsOptions,
  FindTimeOptions,
  TripEntry,
  TripPlan,
  OpenTime,
  IcsExport,
  SearchHit,
  SeriesScope,
  SyncOperationKind,
  SyncState,
  TimeAdjustment,
  TimeMode,
  TokizoraWasmError,
  TravelApplyResult,
  TravelAuto,
  TravelEstimate,
  TravelEstimateValue,
  TravelMode,
  TravelOrigin,
  TravelPlan,
  TravelRequest,
  TravelRequestReason,
  TravelSettings,
  TravelState,
  WeekStart,
} from '../wasm/tokizora_wasm';
import type { ThemeMode } from '../theme/tokens';
import type { ReplacedBackup, SyncCoreBridgeTransport } from './CoreBridgeTransport';
import {
  DEFAULT_PREFERENCES,
  MAX_SECONDARY_TIMEZONES,
  PREFERENCES_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  switchOn,
  createMemoryStorage,
  type StartupRecovery,
  type StorageAdapter,
  type ThemeChoice,
  type UserPreferences,
  type ViewMode,
  type ViewSwitch,
} from './preferences';
import type { AskMethod, AskRequest, EngineAnswers } from './ask';
import {
  WasmCoreTransport,
  initWasm,
  type InitWasmOptions,
} from './WasmCoreTransport';

export type {
  Backup,
  BackupSummary,
  RestoredBackup,
  ReplacedBackup,
  Buffers,
  CalendarItem,
  ChecklistItem,
  Command,
  CoreErrorKind,
  DeviceLocale,
  EnginePreferences,
  HolidayCalendar,
  HolidayCountry,
  EngineMutationResult,
  EngineSnapshot,
  ImportIcsOptions,
  ImportIcsSummary,
  ImportSource,
  ImportWarning,
  ItemKind,
  Layer,
  LayerMember,
  LayerRole,
  LayerSharing,
  LayerSubscription,
  LayoutSpan,
  ParsedQuickAdd,
  ParsedToken,
  ParsedTokenKind,
  PendingSyncOperation,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
  QuietHoursConfig,
  QuietHoursSummary,
  RecurrenceTzMode,
  ExportIcsOptions,
  FindTimeOptions,
  TripEntry,
  TripPlan,
  OpenTime,
  IcsExport,
  SearchHit,
  SeriesScope,
  SyncOperationKind,
  SyncState,
  ThemeMode,
  TimeAdjustment,
  TimeMode,
  TokizoraWasmError,
  TravelApplyResult,
  TravelAuto,
  TravelEstimate,
  TravelEstimateValue,
  TravelMode,
  TravelOrigin,
  TravelPlan,
  TravelRequest,
  TravelRequestReason,
  TravelSettings,
  TravelState,
  WeekStart,
};

export {
  DEFAULT_PREFERENCES,
  MAX_SECONDARY_TIMEZONES,
  PREFERENCES_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  switchOn,
  createMemoryStorage,
  initWasm,
};
export type { InitWasmOptions, StorageAdapter, ThemeChoice, UserPreferences, ViewMode, ViewSwitch };

export interface CoreBridgeOptions {
  wasmUrl?: string;
  wasmBytes?: BufferSource;
  storage?: StorageAdapter;
  seedItems?: CalendarItem[];
  defaultPreferences?: Partial<UserPreferences>;
  /** What the device says about weeks and the clock (tests replace it). */
  readLocale?: () => DeviceLocale;
}

/**
 * UI-facing facade. It owns no engine or storage state: everything is delegated to a
 * `CoreBridgeTransport` (WASM + localStorage on web; a Tauri IPC transport on desktop later),
 * so components never change when the transport does.
 */
export class CoreBridge {
  private readonly transport: SyncCoreBridgeTransport;
  private disposed = false;

  private constructor(transport: SyncCoreBridgeTransport) {
    this.transport = transport;
  }

  /** Default web entry point: loads WASM and hydrates from localStorage. */
  static async create(options?: CoreBridgeOptions): Promise<CoreBridge> {
    return new CoreBridge(await WasmCoreTransport.create(options));
  }

  /** Wraps an already-constructed synchronous transport (tests, alternative runtimes). */
  static fromTransport(transport: SyncCoreBridgeTransport): CoreBridge {
    return new CoreBridge(transport);
  }

  private active(): SyncCoreBridgeTransport {
    if (this.disposed) {
      throw new Error('CoreBridge has been disposed');
    }
    return this.transport;
  }

  getVersion(): string {
    return this.active().getVersion();
  }

  /** Non-null when saved data could not be loaded at startup and was backed up instead. */
  getStartupRecovery(): StartupRecovery | null {
    const transport = this.active() as SyncCoreBridgeTransport & {
      getStartupRecovery?: () => StartupRecovery | null;
    };
    return transport.getStartupRecovery?.() ?? null;
  }

  projectDay(
    dateStr: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedDay {
    return this.active().projectDay(
      dateStr,
      viewTz,
      quietHours,
      includeHiddenLayers,
    );
  }

  projectRange(
    startDate: string,
    endDate: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedRange {
    return this.active().projectRange(
      startDate,
      endDate,
      viewTz,
      quietHours,
      includeHiddenLayers,
    );
  }

  /** The whole weeks that show `month` (`YYYY-MM`), from the first day of the week on. */
  projectMonth(
    month: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedRange {
    return this.active().projectMonth(month, viewTz, quietHours, includeHiddenLayers);
  }

  /** What the device says about weeks and the clock, given to the engine (see the transport docs). */
  syncDeviceLocale(): DeviceLocale {
    return this.active().syncDeviceLocale();
  }

  /** Stored plus implicit layers (calendar ids used by items without a stored layer). */
  listHolidayCalendars(): HolidayCalendar[] {
    return this.active().listHolidayCalendars();
  }

  listLayers(): Layer[] {
    return this.active().listLayers();
  }

  /** Engine preferences; change via `applyCommand({ kind: 'setPreferences', ... })`. */
  getEnginePreferences(): EnginePreferences {
    return this.active().getEnginePreferences();
  }

  /**
   * Personal auto-travel settings and plans; change via `applyCommand` with
   * `setTravelSettings` / `setTravelPlan` (both undoable).
   */
  getTravelState(): TravelState {
    return this.active().getTravelState();
  }

  /** Lookups the host should perform for the visible range (docs/TRAVEL.md section 5). */
  planTravelRequests(
    startDate: string,
    endDate: string,
    viewTz: string,
    nowMs?: number,
    forceItemId?: string,
  ): TravelRequest[] {
    return this.active().planTravelRequests(
      startDate,
      endDate,
      viewTz,
      nowMs,
      forceItemId,
    );
  }

  /**
   * Stores provider answers; stale-fingerprint answers are listed in `rejected`. Undoable only
   * with `recordHistory: true`; never queues provider sync.
   */
  applyTravelEstimates(
    estimates: TravelEstimate[],
    recordHistory?: boolean,
    nowMs?: number,
  ): TravelApplyResult {
    return this.active().applyTravelEstimates(estimates, recordHistory, nowMs);
  }

  listItems(): CalendarItem[] {
    return this.active().listItems();
  }

  listUnscheduled(): CalendarItem[] {
    return this.active().listUnscheduled();
  }

  getItem(itemId: string): CalendarItem | null {
    return this.active().getItem(itemId);
  }

  parseQuickAdd(
    input: string,
    referenceLocal: string,
    viewTz: string,
  ): ParsedQuickAdd {
    return this.active().parseQuickAdd(input, referenceLocal, viewTz);
  }

  exportIcs(options: ExportIcsOptions, viewTz: string, nowMs?: number): IcsExport {
    return this.active().exportIcs(options, viewTz, nowMs);
  }

  findTime(options: FindTimeOptions, viewTz: string, nowMs?: number): OpenTime[] {
    return this.active().findTime(options, viewTz, nowMs);
  }

  tripPlan(id: string, viewTz: string, nowMs?: number): TripPlan {
    return this.active().tripPlan(id, viewTz, nowMs);
  }

  duplicateItem(item: CalendarItem, newId: string): CalendarItem {
    return this.active().duplicateItem(item, newId);
  }

  searchItems(query: string, viewTz: string, nowMs?: number): SearchHit[] {
    return this.active().searchItems(query, viewTz, nowMs);
  }

  adjustTime(timeMode: TimeMode, viewTz: string, by: TimeAdjustment): TimeMode {
    return this.active().adjustTime(timeMode, viewTz, by);
  }

  exportBackup(viewTz: string, nowMs?: number): Backup {
    return this.active().exportBackup(viewTz, nowMs);
  }

  inspectBackup(text: string, viewTz: string): BackupSummary {
    return this.active().inspectBackup(text, viewTz);
  }

  /** Replaces the whole calendar; see the transport docs for what is kept and what fails. */
  restoreBackup(text: string, viewTz: string, nowMs?: number): RestoredBackup {
    return this.active().restoreBackup(text, viewTz, nowMs);
  }

  replacedBackup(): ReplacedBackup | null {
    return this.active().replacedBackup();
  }

  applyCommand(command: Command, nowMs?: number): EngineMutationResult {
    return this.active().applyCommand(command, nowMs);
  }

  bulkShiftRemaining(
    dateStr: string,
    afterMinute: number,
    deltaMin: number,
    viewTz: string,
    nowMs?: number,
  ): EngineMutationResult {
    return this.active().bulkShiftRemaining(
      dateStr,
      afterMinute,
      deltaMin,
      viewTz,
      nowMs,
    );
  }

  /** Imports `.ics` text as one undoable step (see transport docs). */
  importIcs(
    text: string,
    options?: ImportIcsOptions | null,
    nowMs?: number,
  ): ImportIcsSummary {
    return this.active().importIcs(text, options, nowMs);
  }

  undo(nowMs?: number): EngineMutationResult | null {
    return this.active().undo(nowMs);
  }

  redo(nowMs?: number): EngineMutationResult | null {
    return this.active().redo(nowMs);
  }

  canUndo(): boolean {
    return this.active().canUndo();
  }

  canRedo(): boolean {
    return this.active().canRedo();
  }

  pendingSyncCount(): number {
    return this.active().pendingSyncCount();
  }

  pendingSyncOperations(): PendingSyncOperation[] {
    return this.active().pendingSyncOperations();
  }

  nextSyncDeadlineMs(): number | undefined {
    return this.active().nextSyncDeadlineMs();
  }

  flushDueSync(nowMs?: number): PendingSyncOperation[] {
    return this.active().flushDueSync(nowMs);
  }

  ask<M extends AskMethod>(request: AskRequest<M>, nowMs?: number): EngineAnswers[M] {
    return this.active().ask(request, nowMs);
  }

  reloadFromSnapshot(): void {
    this.active().reloadFromSnapshot();
  }

  exportSnapshotJson(): string {
    return this.active().exportSnapshotJson();
  }

  exportSnapshot(): EngineSnapshot {
    return this.active().exportSnapshot();
  }

  getPreferences(): UserPreferences {
    return this.active().getPreferences();
  }

  updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    return this.active().updatePreferences(patch);
  }

  resetDemoData(seedItems?: CalendarItem[]): CalendarItem[] {
    return this.active().resetDemoData(seedItems);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.transport.dispose();
  }
}
