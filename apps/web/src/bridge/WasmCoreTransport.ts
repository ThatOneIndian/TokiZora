import init, { initSync, WasmEngine } from '../wasm/tokizora_wasm';
import type {
  Backup,
  BackupSummary,
  RestoredBackup,
  CalendarItem,
  Command,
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
} from '../wasm/tokizora_wasm';
import { createDemoSeed } from '../data/seed';
import { browserTimeZone, readDeviceLocale } from '../utils/deviceLocale';
import { askChangedData, type AskMethod, type AskRequest, type EngineAnswers } from './ask';
import type { ReplacedBackup, SyncCoreBridgeTransport } from './CoreBridgeTransport';
import {
  applyPreferencesPatch,
  BEFORE_RESTORE_STORAGE_KEY,
  createSafeBrowserStorage,
  isValidTimeZone,
  PREFERENCES_STORAGE_KEY,
  resolveInitialPreferences,
  safeReadStorage,
  safeWriteStorage,
  SNAPSHOT_BACKUP_KEY_PREFIX,
  SNAPSHOT_STORAGE_KEY,
  type StartupRecovery,
  tryWriteStorage,
  type StorageAdapter,
  type UserPreferences,
  writeDurably,
} from './preferences';

export interface InitWasmOptions {
  wasmUrl?: string;
  wasmBytes?: BufferSource;
}

export interface WasmCoreTransportOptions {
  wasmUrl?: string;
  wasmBytes?: BufferSource;
  storage?: StorageAdapter;
  seedItems?: CalendarItem[];
  defaultPreferences?: Partial<UserPreferences>;
  /** What the device says about weeks and the clock (tests replace it). */
  readLocale?: () => DeviceLocale;
}

let wasmInitialized = false;
let wasmInitPromise: Promise<void> | null = null;

export async function initWasm(options?: InitWasmOptions): Promise<void> {
  if (wasmInitialized) {
    return;
  }

  if (options?.wasmBytes) {
    initSync({ module: options.wasmBytes });
    wasmInitialized = true;
    return;
  }

  if (!wasmInitPromise) {
    const wasmUrl = options?.wasmUrl ?? '/wasm/tokizora_wasm_bg.wasm';
    wasmInitPromise = init({ module_or_path: wasmUrl })
      .then(() => {
        wasmInitialized = true;
      })
      .catch((error) => {
        wasmInitPromise = null;
        throw error;
      });
  }

  await wasmInitPromise;
}

/** A failure with words for the user, shaped like the engine's own rejections. */
function restoreFailure(message: string): Error & { kind: string } {
  return Object.assign(new Error(message), { kind: 'invalidArgument' });
}

function isEngineSupportedTimeZone(engine: WasmEngine, tz: string): boolean {
  if (!isValidTimeZone(tz)) {
    return false;
  }
  try {
    engine.projectDay('2026-01-01', tz, null);
    return true;
  } catch {
    return false;
  }
}

/**
 * Browser transport: `WasmEngine` (crates/tokizora-wasm) plus localStorage persistence
 * under SNAPSHOT_STORAGE_KEY / PREFERENCES_STORAGE_KEY. All WASM calls live here.
 */
export class WasmCoreTransport implements SyncCoreBridgeTransport {
  private engine: WasmEngine;
  private readonly storage: StorageAdapter;
  private preferences: UserPreferences;
  private readonly recovery: StartupRecovery | null;
  private readonly readLocale: () => DeviceLocale;
  /** Given to every engine this transport makes; never stored. */
  private locale: DeviceLocale;

  private constructor(
    engine: WasmEngine,
    storage: StorageAdapter,
    preferences: UserPreferences,
    recovery: StartupRecovery | null = null,
    readLocale: () => DeviceLocale = readDeviceLocale,
  ) {
    this.readLocale = readLocale;
    this.locale = readLocale();
    this.engine = this.withLocale(engine);
    this.storage = storage;
    this.preferences = preferences;
    this.recovery = recovery;
  }

  private withLocale(engine: WasmEngine): WasmEngine {
    const request: EngineRequest = { method: 'setDeviceLocale', timeZone: browserTimeZone(), ...this.locale };
    engine.dispatchJson(JSON.stringify(request), null);
    return engine;
  }

  syncDeviceLocale(): DeviceLocale {
    this.locale = this.readLocale();
    this.withLocale(this.engine);
    return { ...this.locale };
  }

  /** Non-null when saved data existed but could not be loaded (see `StartupRecovery`). */
  getStartupRecovery(): StartupRecovery | null {
    return this.recovery ? { ...this.recovery } : null;
  }

  static async create(
    options?: WasmCoreTransportOptions,
  ): Promise<WasmCoreTransport> {
    await initWasm({
      wasmUrl: options?.wasmUrl,
      wasmBytes: options?.wasmBytes,
    });

    const storage = options?.storage ?? createSafeBrowserStorage();

    let engine: WasmEngine | null = null;
    let recovery: StartupRecovery | null = null;
    const rawSnapshot = safeReadStorage(storage, SNAPSHOT_STORAGE_KEY);
    if (rawSnapshot !== null && rawSnapshot.trim() !== '') {
      let reason = 'Saved calendar data is not in a format this version can read.';
      try {
        const parsedSnapshot = JSON.parse(rawSnapshot) as unknown;
        if (
          parsedSnapshot &&
          typeof parsedSnapshot === 'object' &&
          !Array.isArray(parsedSnapshot) &&
          Array.isArray((parsedSnapshot as Record<string, unknown>).items)
        ) {
          engine = WasmEngine.fromSnapshot(rawSnapshot);
        }
      } catch (error) {
        engine = null;
        if (error instanceof Error && error.message) {
          reason = error.message;
        }
      }

      if (!engine) {
        // Never replace real saved data with the demo seed: keep a verbatim backup and
        // start empty. If the backup cannot be written, stop persisting this session so
        // the original key is left untouched.
        const backupKey = `${SNAPSHOT_BACKUP_KEY_PREFIX}${Date.now()}`;
        const backedUp = tryWriteStorage(storage, backupKey, rawSnapshot);
        recovery = {
          reason,
          backupKey: backedUp ? backupKey : null,
          persistenceEnabled: backedUp,
        };
        engine = new WasmEngine([]);
      }
    }

    if (!engine) {
      // First run (nothing saved yet): seed the demo calendar.
      const initialItems = options?.seedItems ?? createDemoSeed();
      engine = new WasmEngine(initialItems);
      safeWriteStorage(storage, SNAPSHOT_STORAGE_KEY, engine.exportSnapshotJson());
    }

    const bound = engine;
    const preferences = resolveInitialPreferences(
      safeReadStorage(storage, PREFERENCES_STORAGE_KEY),
      options?.defaultPreferences,
      (tz) => isEngineSupportedTimeZone(bound, tz),
    );

    return new WasmCoreTransport(engine, storage, preferences, recovery, options?.readLocale);
  }

  private persistSnapshot(): void {
    if (this.recovery && !this.recovery.persistenceEnabled) {
      return;
    }
    safeWriteStorage(
      this.storage,
      SNAPSHOT_STORAGE_KEY,
      this.engine.exportSnapshotJson(),
    );
  }

  getVersion(): string {
    return this.engine.getVersion();
  }

  projectDay(
    dateStr: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedDay {
    return this.engine.projectDay(
      dateStr,
      viewTz,
      quietHours ?? null,
      includeHiddenLayers ?? false,
    );
  }

  projectRange(
    startDate: string,
    endDate: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedRange {
    return this.engine.projectRange(
      startDate,
      endDate,
      viewTz,
      quietHours ?? null,
      includeHiddenLayers ?? false,
    );
  }

  projectMonth(
    month: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): ProjectedRange {
    return this.request({
      method: 'projectMonth',
      month,
      viewTz,
      quietHours: quietHours ?? null,
      includeHiddenLayers: includeHiddenLayers ?? false,
    });
  }

  listHolidayCalendars(): HolidayCalendar[] {
    return this.request({ method: 'listHolidayCalendars' });
  }

  listLayers(): Layer[] {
    return this.engine.listLayers();
  }

  getEnginePreferences(): EnginePreferences {
    return this.engine.getPreferences();
  }

  getTravelState(): TravelState {
    return this.engine.getTravelState();
  }

  planTravelRequests(
    startDate: string,
    endDate: string,
    viewTz: string,
    nowMs?: number,
    forceItemId?: string,
  ): TravelRequest[] {
    return this.engine.planTravelRequests(
      startDate,
      endDate,
      viewTz,
      nowMs ?? null,
      forceItemId ?? null,
    );
  }

  applyTravelEstimates(
    estimates: TravelEstimate[],
    recordHistory?: boolean,
    nowMs?: number,
  ): TravelApplyResult {
    const result = this.engine.applyTravelEstimates(
      estimates,
      recordHistory ?? false,
      nowMs ?? null,
    );
    if (result.accepted.length > 0) {
      this.persistSnapshot();
    }
    return result;
  }

  listItems(): CalendarItem[] {
    return this.engine.listItems();
  }

  listUnscheduled(): CalendarItem[] {
    return this.engine.listUnscheduled();
  }

  getItem(itemId: string): CalendarItem | null {
    return this.engine.getItem(itemId);
  }

  parseQuickAdd(
    input: string,
    referenceLocal: string,
    viewTz: string,
  ): ParsedQuickAdd {
    return this.engine.parseQuickAdd(input, referenceLocal, viewTz);
  }

  private request<T>(request: EngineRequest, nowMs?: number): T {
    return JSON.parse(this.engine.dispatchJson(JSON.stringify(request), nowMs ?? null)) as T;
  }

  ask<M extends AskMethod>(request: AskRequest<M>, nowMs?: number): EngineAnswers[M] {
    const answer = this.request<EngineAnswers[M]>(request, nowMs);
    if (askChangedData(request, answer)) {
      this.persistSnapshot();
    }
    return answer;
  }

  exportIcs(options: ExportIcsOptions, viewTz: string, nowMs?: number): IcsExport {
    return this.request({ method: 'exportIcs', options, viewTz }, nowMs);
  }

  findTime(options: FindTimeOptions, viewTz: string, nowMs?: number): OpenTime[] {
    return this.request({ method: 'findTime', options, viewTz }, nowMs);
  }

  tripPlan(id: string, viewTz: string, nowMs?: number): TripPlan {
    return this.request({ method: 'tripPlan', id, viewTz }, nowMs);
  }

  duplicateItem(item: CalendarItem, newId: string): CalendarItem {
    return this.request({ method: 'duplicateItem', item, newId });
  }

  searchItems(query: string, viewTz: string, nowMs?: number): SearchHit[] {
    return this.request({ method: 'searchItems', query, viewTz }, nowMs);
  }

  adjustTime(timeMode: TimeMode, viewTz: string, by: TimeAdjustment): TimeMode {
    return this.request({ method: 'adjustTime', timeMode, viewTz, ...by });
  }

  exportBackup(viewTz: string, nowMs?: number): Backup {
    return this.request({ method: 'exportBackup', viewTz }, nowMs);
  }

  inspectBackup(text: string, viewTz: string): BackupSummary {
    return this.request({ method: 'inspectBackup', text, viewTz });
  }

  /**
   * Restores on a second engine first. What is replaced is written to its own key and the new
   * calendar is saved only after that; the live engine, its undo history and both keys stay as they
   * were unless every step worked. A write the browser refused (`persisted`) counts as failed.
   */
  restoreBackup(text: string, viewTz: string, nowMs?: number): RestoredBackup {
    if (this.recovery && !this.recovery.persistenceEnabled) {
      throw restoreFailure('Changes can’t be saved in this browser right now, so nothing was restored.');
    }
    const next = this.withLocale(WasmEngine.fromSnapshot(this.engine.exportSnapshotJson()));
    let restored: RestoredBackup;
    try {
      restored = JSON.parse(
        next.dispatchJson(JSON.stringify({ method: 'restoreBackup', text, viewTz }), nowMs ?? null),
      ) as RestoredBackup;
    } catch (error) {
      next.free();
      throw error;
    }
    const keys = [SNAPSHOT_STORAGE_KEY, BEFORE_RESTORE_STORAGE_KEY];
    const earlier = keys.map((key) => safeReadStorage(this.storage, key));
    const saved =
      (restored.replaced === null ||
        writeDurably(this.storage, BEFORE_RESTORE_STORAGE_KEY, restored.replaced.text)) &&
      writeDurably(this.storage, SNAPSHOT_STORAGE_KEY, next.exportSnapshotJson());
    if (!saved) {
      keys.forEach((key, i) => {
        try {
          const value = earlier[i];
          if (value === null) {
            this.storage.removeItem(key);
          } else {
            this.storage.setItem(key, value);
          }
        } catch {
          // Nothing more to do: the engine was never swapped.
        }
      });
      next.free();
      throw restoreFailure('Couldn’t save the restored calendar, so nothing was changed. Free some space in this browser and try again.');
    }
    const old = this.engine;
    this.engine = next;
    try {
      old.free();
    } catch {
      // Ignore double-free if underlying instance was already released.
    }
    return restored;
  }

  replacedBackup(): ReplacedBackup | null {
    const text = safeReadStorage(this.storage, BEFORE_RESTORE_STORAGE_KEY);
    if (text === null) {
      return null;
    }
    try {
      return { text, createdMs: this.inspectBackup(text, 'UTC').createdMs };
    } catch {
      return null;
    }
  }

  applyCommand(command: Command, nowMs?: number): EngineMutationResult {
    const result = this.engine.applyCommand(command, nowMs ?? null);
    this.persistSnapshot();
    return result;
  }

  bulkShiftRemaining(
    dateStr: string,
    afterMinute: number,
    deltaMin: number,
    viewTz: string,
    nowMs?: number,
  ): EngineMutationResult {
    const result = this.engine.bulkShiftRemaining(
      dateStr,
      afterMinute,
      deltaMin,
      viewTz,
      nowMs ?? null,
    );
    this.persistSnapshot();
    return result;
  }

  importIcs(
    text: string,
    options?: ImportIcsOptions | null,
    nowMs?: number,
  ): ImportIcsSummary {
    const summary = this.engine.importIcs(text, options ?? null, nowMs ?? null);
    this.persistSnapshot();
    return summary;
  }

  undo(nowMs?: number): EngineMutationResult | null {
    const result = this.engine.undo(nowMs ?? null);
    if (result) {
      this.persistSnapshot();
    }
    return result;
  }

  redo(nowMs?: number): EngineMutationResult | null {
    const result = this.engine.redo(nowMs ?? null);
    if (result) {
      this.persistSnapshot();
    }
    return result;
  }

  canUndo(): boolean {
    return this.engine.canUndo();
  }

  canRedo(): boolean {
    return this.engine.canRedo();
  }

  pendingSyncCount(): number {
    return this.engine.pendingSyncCount();
  }

  pendingSyncOperations(): PendingSyncOperation[] {
    return this.engine.pendingSyncOperations();
  }

  nextSyncDeadlineMs(): number | undefined {
    return this.engine.nextSyncDeadlineMs();
  }

  flushDueSync(nowMs?: number): PendingSyncOperation[] {
    const flushed = this.engine.flushDueSync(nowMs ?? null);
    if (flushed.length > 0) {
      this.persistSnapshot();
    }
    return flushed;
  }

  reloadFromSnapshot(): void {
    const next = this.withLocale(WasmEngine.fromSnapshot(this.engine.exportSnapshotJson()));
    const old = this.engine;
    this.engine = next;
    try {
      old.free();
    } catch {
      // Ignore double-free if underlying instance was already released.
    }
    this.persistSnapshot();
  }

  exportSnapshotJson(): string {
    return this.engine.exportSnapshotJson();
  }

  exportSnapshot(): EngineSnapshot {
    return this.engine.exportSnapshot();
  }

  getPreferences(): UserPreferences {
    return {
      ...this.preferences,
      secondaryTimeZones: [...this.preferences.secondaryTimeZones],
    };
  }

  updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    this.preferences = applyPreferencesPatch(this.preferences, patch, (tz) =>
      isEngineSupportedTimeZone(this.engine, tz),
    );
    safeWriteStorage(
      this.storage,
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(this.preferences),
    );
    return this.getPreferences();
  }

  resetDemoData(seedItems?: CalendarItem[]): CalendarItem[] {
    const nextEngine = this.withLocale(new WasmEngine(seedItems ?? createDemoSeed()));
    try {
      this.engine.free();
    } catch {
      // Ignore double-free if underlying instance was already released.
    }
    this.engine = nextEngine;
    this.persistSnapshot();
    return this.engine.listItems();
  }

  dispose(): void {
    try {
      this.engine.free();
    } catch {
      // Ignore if already freed.
    }
  }
}
