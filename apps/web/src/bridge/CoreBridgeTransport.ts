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
  EngineSnapshot,
  ImportIcsOptions,
  ImportIcsSummary,
  Layer,
  ParsedQuickAdd,
  PendingSyncOperation,
  ProjectedDay,
  ProjectedRange,
  QuietHoursConfig,
  ExportIcsOptions,
  FindTimeOptions,
  TripPlan,
  OpenTime,
  IcsExport,
  SearchHit,
  TimeAdjustment,
  TimeMode,
  TravelApplyResult,
  TravelEstimate,
  TravelRequest,
  TravelState,
} from '../wasm/tokizora_wasm';
import type { AskMethod, AskRequest, EngineAnswers } from './ask';
import type { UserPreferences } from './preferences';

/** What the last restore replaced: a backup file's text and when it was made (null when unknown). */
export interface ReplacedBackup {
  text: string;
  createdMs: number | null;
}

/** How a transport hands back results: sync (WASM), async (Tauri IPC), or either. */
export type TransportResult<Mode extends 'sync' | 'async' | 'maybe', T> =
  Mode extends 'sync' ? T : Mode extends 'async' ? Promise<T> : T | Promise<T>;

/**
 * Coarse-grained engine surface the UI depends on (docs/DESKTOP.md, "Swapping WasmEngine
 * Behind CoreBridge"). One call per user intent, never per field.
 *
 * Implementations:
 * - `WasmCoreTransport` (web): `WasmEngine` + localStorage, synchronous.
 * - `TauriCoreTransport` (desktop, not implemented yet): `invoke('tokizora_*')`, asynchronous.
 */
export interface CoreBridgeTransportShape<
  Mode extends 'sync' | 'async' | 'maybe',
> {
  // Reads
  getVersion(): TransportResult<Mode, string>;
  /** `includeHiddenLayers` also projects layers hidden from home (single-layer views). */
  projectDay(
    dateStr: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): TransportResult<Mode, ProjectedDay>;
  projectRange(
    startDate: string,
    endDate: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): TransportResult<Mode, ProjectedRange>;
  /** The whole weeks that show `month` (`YYYY-MM`), from the first day of the week on. */
  projectMonth(
    month: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
    includeHiddenLayers?: boolean,
  ): TransportResult<Mode, ProjectedRange>;
  /**
   * Reads what the device says about weeks and the clock, gives it to the engine (never stored) and
   * returns it. Call it at the start and when the app comes forward; engines made later get it too.
   * On the Mac the host asks macOS itself.
   */
  syncDeviceLocale(): TransportResult<Mode, DeviceLocale>;
  /** The built-in holiday calendars (Japan, United States) and whether each is on. Read-only; they are never stored. */
  listHolidayCalendars(): TransportResult<Mode, HolidayCalendar[]>;
  /** Stored layers plus implicit ones (calendar ids used by items without a stored layer). */
  listLayers(): TransportResult<Mode, Layer[]>;
  /**
   * Engine preferences (`syncLocalOnlyItems`, `defaultRecurrenceTzMode`). Change them with the
   * reversible `{ kind: 'setPreferences' }` command; distinct from host `UserPreferences`.
   */
  getEnginePreferences(): TransportResult<Mode, EnginePreferences>;
  listItems(): TransportResult<Mode, CalendarItem[]>;
  listUnscheduled(): TransportResult<Mode, CalendarItem[]>;
  getItem(itemId: string): TransportResult<Mode, CalendarItem | null>;
  parseQuickAdd(
    input: string,
    referenceLocal: string,
    viewTz: string,
  ): TransportResult<Mode, ParsedQuickAdd>;
  /** Calendars, or one item, as `.ics` text. Changes nothing. */
  exportIcs(
    options: ExportIcsOptions,
    viewTz: string,
    nowMs?: number,
  ): TransportResult<Mode, IcsExport>;
  /** Open times for a new event, soonest first. */
  findTime(
    options: FindTimeOptions,
    viewTz: string,
    nowMs?: number,
  ): TransportResult<Mode, OpenTime[]>;
  /** A trip day by day. */
  tripPlan(id: string, viewTz: string, nowMs?: number): TransportResult<Mode, TripPlan>;
  /** A fresh copy to change and save as a new item; changes nothing itself. */
  duplicateItem(item: CalendarItem, newId: string): TransportResult<Mode, CalendarItem>;
  /** Finds items by title, place, checklist or notes: upcoming first, then undated, then past. */
  searchItems(
    query: string,
    viewTz: string,
    nowMs?: number,
  ): TransportResult<Mode, SearchHit[]>;
  /** Everything as one file (named like `Tokizora 2026-12-13 1830.json`). Changes nothing. */
  exportBackup(viewTz: string, nowMs?: number): TransportResult<Mode, Backup>;
  /** What a backup holds, to ask before restoring it. Rejects with `invalidBackup` for a bad file. */
  inspectBackup(text: string, viewTz: string): TransportResult<Mode, BackupSummary>;
  /**
   * Replaces the whole calendar and clears undo. What it replaces is kept durably FIRST (see
   * `replacedBackup`); when that or the save fails, it rejects and nothing has changed.
   */
  restoreBackup(
    text: string,
    viewTz: string,
    nowMs?: number,
  ): TransportResult<Mode, RestoredBackup>;
  /** What the last restore replaced, for Bring back; null when nothing was kept. */
  replacedBackup(): TransportResult<Mode, ReplacedBackup | null>;
  /** The time an item gets when dragged; pass it on in a command to store it. */
  adjustTime(
    timeMode: TimeMode,
    viewTz: string,
    by: TimeAdjustment,
  ): TransportResult<Mode, TimeMode>;

  /**
   * Personal auto-travel settings and per-item plans (docs/TRAVEL.md). Change them with the
   * reversible `setTravelSettings` / `setTravelPlan` commands via `applyCommand`.
   */
  getTravelState(): TransportResult<Mode, TravelState>;
  /**
   * Lookups the host should perform for a visible range (docs/TRAVEL.md section 5). Also tells
   * the engine which viewport the answers belong to, so `applyTravelEstimates` can validate them.
   */
  planTravelRequests(
    startDate: string,
    endDate: string,
    viewTz: string,
    nowMs?: number,
    /** Plan key to re-request even when its estimate is fresh (the user's Refresh). */
    forceItemId?: string,
  ): TransportResult<Mode, TravelRequest[]>;
  /**
   * Stores provider answers. Answers whose fingerprint no longer matches are ignored and listed
   * in `rejected`. Only `recordHistory: true` (user Refresh / first enable) enters Undo history.
   * Never queues provider sync.
   */
  applyTravelEstimates(
    estimates: TravelEstimate[],
    recordHistory?: boolean,
    nowMs?: number,
  ): TransportResult<Mode, TravelApplyResult>;

  // Mutations (reversible commands in Rust)
  applyCommand(
    command: Command,
    nowMs?: number,
  ): TransportResult<Mode, EngineMutationResult>;
  bulkShiftRemaining(
    dateStr: string,
    afterMinute: number,
    deltaMin: number,
    viewTz: string,
    nowMs?: number,
  ): TransportResult<Mode, EngineMutationResult>;
  /**
   * Imports an iCalendar (`.ics`) document as one undoable, idempotent step (core `import_ics`).
   * Rejects with `kind: 'invalidIcs'` for unreadable input and `'layerReadOnly'` when the target
   * layer is read-only for me.
   */
  importIcs(
    text: string,
    options?: ImportIcsOptions | null,
    nowMs?: number,
  ): TransportResult<Mode, ImportIcsSummary>;
  undo(nowMs?: number): TransportResult<Mode, EngineMutationResult | null>;
  redo(nowMs?: number): TransportResult<Mode, EngineMutationResult | null>;

  // History + sync-debounce state
  canUndo(): TransportResult<Mode, boolean>;
  canRedo(): TransportResult<Mode, boolean>;
  pendingSyncCount(): TransportResult<Mode, number>;
  pendingSyncOperations(): TransportResult<Mode, PendingSyncOperation[]>;
  nextSyncDeadlineMs(): TransportResult<Mode, number | undefined>;
  flushDueSync(nowMs?: number): TransportResult<Mode, PendingSyncOperation[]>;

  // Snapshots
  exportSnapshot(): TransportResult<Mode, EngineSnapshot>;
  exportSnapshotJson(): TransportResult<Mode, string>;
  /**
   * Replaces the engine with one made from its own snapshot: everything stays (items, calendars,
   * preferences, travel) and the undo history is empty. First-run setup uses it so its choices are
   * the starting point, not something Undo can take back. The device locale is kept.
   */
  reloadFromSnapshot(): TransportResult<Mode, void>;

  /** Any request of `EngineAnswers`, for what has no method of its own. */
  ask<M extends AskMethod>(request: AskRequest<M>, nowMs?: number): TransportResult<Mode, EngineAnswers[M]>;

  // Lifecycle + preferences (web: localStorage, desktop: SQLite `preferences` table)
  getPreferences(): TransportResult<Mode, UserPreferences>;
  updatePreferences(
    patch: Partial<UserPreferences>,
  ): TransportResult<Mode, UserPreferences>;
  /** Replaces every item (none by default), as one step that cannot be undone. */
  resetCalendar(items?: CalendarItem[]): TransportResult<Mode, CalendarItem[]>;
  dispose(): TransportResult<Mode, void>;
}

/** Async-capable transport: every method may return a value or a Promise. */
export type CoreBridgeTransport = CoreBridgeTransportShape<'maybe'>;
/** Transport whose methods all return plain values (the browser WASM transport). */
export type SyncCoreBridgeTransport = CoreBridgeTransportShape<'sync'>;
/** Transport whose methods all return Promises (what a Tauri IPC transport exposes). */
export type AsyncCoreBridgeTransport = CoreBridgeTransportShape<'async'>;

export const CORE_BRIDGE_TRANSPORT_METHODS = [
  'getVersion',
  'projectDay',
  'projectRange',
  'projectMonth',
  'syncDeviceLocale',
  'listItems',
  'listUnscheduled',
  'listLayers',
  'listHolidayCalendars',
  'getEnginePreferences',
  'getTravelState',
  'planTravelRequests',
  'applyTravelEstimates',
  'getItem',
  'parseQuickAdd',
  'exportIcs',
  'findTime',
  'tripPlan',
  'duplicateItem',
  'searchItems',
  'adjustTime',
  'exportBackup',
  'inspectBackup',
  'restoreBackup',
  'replacedBackup',
  'ask',
  'applyCommand',
  'bulkShiftRemaining',
  'importIcs',
  'undo',
  'redo',
  'flushDueSync',
  'pendingSyncOperations',
  'canUndo',
  'canRedo',
  'pendingSyncCount',
  'nextSyncDeadlineMs',
  'exportSnapshot',
  'exportSnapshotJson',
  'reloadFromSnapshot',
  'resetCalendar',
  'getPreferences',
  'updatePreferences',
  'dispose',
] as const satisfies ReadonlyArray<keyof CoreBridgeTransport>;

/** Methods that take items on their way to the engine. */
const TAKES_ITEMS = new Set<string>(['applyCommand', 'duplicateItem', 'ask']);

/**
 * What the engine only adds on the way out (the title as shown, the other calendars' copies) is never sent back.
 * Fields set to `undefined` are left out as well: the WASM engine refuses them for a plain yes or no.
 */
export function withoutShownParts<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(withoutShownParts) as T;
  }
  if (value && typeof value === 'object') {
    const kept = Object.entries(value).filter(
      ([key, part]) => part !== undefined && key !== 'displayTitle' && key !== 'copies',
    );
    return Object.fromEntries(kept.map(([key, part]) => [key, withoutShownParts(part)])) as T;
  }
  return value;
}

/** Lifts any transport (sync or async) to the all-Promise form; sync throws become rejections. */
export function toAsyncTransport(
  transport: CoreBridgeTransport,
): AsyncCoreBridgeTransport {
  const lifted: Record<string, unknown> = {};
  for (const method of CORE_BRIDGE_TRANSPORT_METHODS) {
    lifted[method] = (...args: unknown[]) =>
      new Promise((resolve) => {
        const fn = transport[method] as (...a: unknown[]) => unknown;
        resolve(fn.apply(transport, TAKES_ITEMS.has(method) ? withoutShownParts(args) : args));
      });
  }
  return lifted as unknown as AsyncCoreBridgeTransport;
}
