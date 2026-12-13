/* tslint:disable */
/* eslint-disable */

export type CoreErrorKind =
| 'invalidTimeZone'
| 'invalidTimestamp'
| 'invalidDateTime'
| 'invalidDate'
| 'invalidTimeRange'
| 'invalidRecurrenceRule'
| 'itemNotFound'
| 'invalidCommand'
| 'parseError'
| 'serializationError'
| 'invalidIcs'
| 'invalidBackup'
| 'layerReadOnly'
| 'seriesDaysFixed'
| 'layerNotFound'
| 'invalidLayer'
| 'invalidArgument';

export interface TokizoraWasmError extends Error {
    kind: CoreErrorKind;
}

export type ItemKind = 'context' | 'event' | 'task' | 'tbdDraft';

export type SyncState = 'localOnly' | 'clean' | 'pendingPush' | 'conflict';

export type TimeMode =
| { kind: 'fixedUtc'; startUtc: string; endUtc: string }
| { kind: 'floatingLocal'; startLocal: string; endLocal: string; originTz?: string | null }
| { kind: 'allDay'; startDate: string; endDate: string }
| { kind: 'unscheduled' };

export interface Buffers {
    prepMin: number;
    travelMin: number;
    recoveryMin: number;
}

export interface ChecklistItem {
    id: string;
    label: string;
    done: boolean;
}

export interface CalendarItem {
    id: string;
    calendarId: string;
    externalId?: string | null;
    icalUid?: string | null;
    kind: ItemKind;
    title: string;
    notes: string;
    location: string;
    timeMode: TimeMode;
    buffers: Buffers;
    rrule?: string | null;
    recurrenceMasterId?: string | null;
    originalStartUtc?: string | null;
    isCancelled: boolean;
    isCompleted: boolean;
    checklist: ChecklistItem[];
    colorHex?: string | null;
    syncState: SyncState;
    importSource?: ImportSource | null;
    /** IANA zone a recurring fixedUtc master is anchored to (host supplies the view tz at creation). */
    originTz?: string | null;
    /** Per-series override of the engine default recurrence mode. */
    recurrenceTzMode?: RecurrenceTzMode | null;
    /** Minutes of notice before prep and travel begin; missing = the app's setting, negative = no alert. */
    alertLeadMin?: number | null;
}

export type RecurrenceTzMode = 'origin' | 'followCurrent';

export interface EnginePreferences {
    /** Queue LocalOnly items for provider sync (default false). */
    syncLocalOnlyItems: boolean;
    /** Mode for recurring fixedUtc masters without their own recurrenceTzMode (default 'origin'). */
    defaultRecurrenceTzMode: RecurrenceTzMode;
    /** First day of the week; absent follows the device. */
    weekStart?: WeekStart | null;
    /** Countries whose public holidays are shown; absent means none. */
    holidays?: HolidayCountry[];
}

export type HolidayCountry = 'jp' | 'us';

/** Holidays are all-day items with ids and calendar ids that start with `holidays:`; `notes` holds the Japanese name. */
export interface HolidayCalendar {
    country: HolidayCountry;
    calendarId: string;
    name: string;
    colorHex: string;
    isOn: boolean;
}

export type WeekStart = 'sunday' | 'monday' | 'saturday';

/** What the device says about weeks and clocks; sent at every start, never stored. */
export interface DeviceLocale {
    /** Labels say `2:30 PM` instead of `14:30`. */
    hour12: boolean;
    weekStart: WeekStart;
}

export type LayerRole = 'owner' | 'editor' | 'viewer' | 'free_busy';

export interface LayerMember {
    memberId: string;
    displayName: string;
    role: LayerRole;
    handle?: string | null;
}

export interface LayerSharing {
    ownerId: string;
    ownerDisplayName: string;
    myRole: LayerRole;
    members: LayerMember[];
    remoteId?: string | null;
}

export interface LayerSubscription {
    showOnHome: boolean;
    /** #RRGGBB */
    colorOverride?: string | null;
    muted: boolean;
}

export interface Layer {
    /** Equals CalendarItem.calendarId. */
    id: string;
    name: string;
    colorHex?: string | null;
    sharing?: LayerSharing | null;
    subscription: LayerSubscription;
}

export interface ImportSource {
    uid: string;
    recurrenceId?: string | null;
    calendarName: string;
    importId: string;
}

export interface ImportIcsOptions {
    /** Layer name used when the file has no X-WR-CALNAME. */
    calendarName?: string | null;
    /** Explicit import id; otherwise derived deterministically from the layer id. */
    importId?: string | null;
    /** Explicit layer id (items' calendarId); otherwise derived from the layer name. */
    layerId?: string | null;
    /** Color applied to newly imported items. */
    colorHex?: string | null;
}

export interface ImportWarning {
    /** Source UID, or '' for file-level warnings. */
    uid: string;
    message: string;
}

export interface ImportIcsSummary {
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
    layerId: string;
    layerName: string;
    importId: string;
    warnings: ImportWarning[];
    mutation: EngineMutationResult;
}

export interface QuietHoursConfig {
    startMin?: number;
    endMin?: number;
    collapsed?: boolean;
    seamPx?: number;
    pxPerHour?: number;
}

export interface QuietHoursSummary {
    startMin: number;
    endMin: number;
    collapsed: boolean;
    seamPx: number;
    gridStartMin: number;
    totalGridPx: number;
    hiddenItemCount: number;
    label: string;
}

export interface LayoutSpan {
    startMin: number;
    endMin: number;
    durationMin: number;
    topPx: number;
    heightPx: number;
    topNorm: number;
    heightNorm: number;
}

export interface ProjectedTimedItem {
    item: CalendarItem;
    occurrenceId: string;
    date: string;
    startLabel: string;
    endLabel: string;
    isFloating: boolean;
    isRecurring: boolean;
    startMin: number;
    endMin: number;
    effectiveStartMin: number;
    effectiveEndMin: number;
    columnIndex: number;
    columnCount: number;
    coreSpan: LayoutSpan;
    prepWing: LayoutSpan | null;
    travelWing: LayoutSpan | null;
    recoveryWing: LayoutSpan | null;
    hasBufferConflict: boolean;
    hasCoreConflict: boolean;
    /** Effective layer colour (override, else layer colour). */
    layerColor?: string | null;
    /** Layer is read-only for me (viewer / free_busy). */
    readOnly?: boolean;
    /** Untitled busy block from a free_busy layer. */
    busyOnly?: boolean;
    /** Set when the effective travel buffer comes from a personal auto estimate. */
    travelAuto?: TravelAuto | null;
}

export interface ProjectedDay {
    date: string;
    viewTz: string;
    contextRibbons: CalendarItem[];
    allDayItems: CalendarItem[];
    timedItems: ProjectedTimedItem[];
    quietHours: QuietHoursSummary;
}

export interface ProjectedRange {
    startDate: string;
    endDate: string;
    viewTz: string;
    days: ProjectedDay[];
    contextRibbons: CalendarItem[];
}

export type ParsedTokenKind =
| 'kind'
| 'title'
| 'date'
| 'time'
| 'duration'
| 'buffer'
| 'timeMode'
| 'repeat'
| 'location';

export interface ParsedToken {
    kind: ParsedTokenKind;
    raw: string;
    label: string;
    startIndex: number;
    endIndex: number;
}

export interface ParsedQuickAdd {
    draft: CalendarItem;
    tokens: ParsedToken[];
    summary: string;
    /** What could not be meant as typed ("2/30"), in words for the user. */
    warnings?: string[];
}

export type SeriesScope = 'one' | 'following' | 'all';

/** How far a dragged item moved, and how much longer (or shorter) it became. */
export interface TimeAdjustment {
    days?: number;
    minutes?: number;
    lengthDeltaMin?: number;
}

/** Nothing set exports every calendar. One item leaves out buffers and checklists. */
export interface ExportIcsOptions {
    calendarId?: string;
    itemId?: string;
}

export interface IcsExport {
    fileName: string;
    text: string;
    count: number;
}

export interface FindTimeOptions {
    durationMin?: number;
    buffers?: Buffers;
    /** First day to look at; today by default. */
    from?: string;
    days?: number;
    /** Minutes of the day the event must fall between, in both zones. */
    earliestMin?: number;
    latestMin?: number;
    otherTz?: string;
    weekdaysOnly?: boolean;
    limit?: number;
}

export interface OpenTime {
    date: string;
    startUtc: string;
    endUtc: string;
    startLabel: string;
    endLabel: string;
    other: { date: string; startLabel: string; endLabel: string; dayOffset: number } | null;
    /** Something that lasts all day, such as a trip. */
    dayNote: string | null;
}

export interface TripEntry {
    item: CalendarItem;
    startLabel: string | null;
    endLabel: string | null;
    /** The last day, for something that runs on past this one. */
    until: string | null;
}

export interface TripDay {
    date: string;
    number: number;
    isToday: boolean;
    entries: TripEntry[];
}

/** A trip day by day. */
export interface TripPlan {
    item: CalendarItem;
    startDate: string;
    endDate: string;
    /** `0` on the first day, negative once it has begun. */
    startsInDays: number;
    isOver: boolean;
    days: TripDay[];
    entryCount: number;
    openDays: number;
}

export interface SearchHit {
    /** Ready to open: for a repeating item, its next occurrence (or the last one). */
    item: CalendarItem;
    date: string | null;
    isPast: boolean;
    isRepeating: boolean;
    matched: 'title' | 'location' | 'checklist' | 'notes';
}

export type Command =
| { kind: 'createItem'; item: CalendarItem }
| { kind: 'updateItem'; item: CalendarItem }
| { kind: 'deleteItem'; itemId: string }
| {
    kind: 'editSeries';
    /** The occurrence as it was shown; only differences to `item` reach the series. */
    base: CalendarItem;
    item: CalendarItem;
    scope: SeriesScope;
    /** Id for the second half when `following` splits the series. */
    newId?: string;
    viewTz: string;
}
| { kind: 'deleteFollowing'; itemId: string; originalStart: string; viewTz: string }
| { kind: 'scheduleItem'; itemId: string; timeMode: TimeMode }
| { kind: 'bulkShift'; itemIds: string[]; deltaMin: number }
| { kind: 'setPreferences'; preferences: EnginePreferences }
| { kind: 'upsertLayer'; layer: Layer }
| { kind: 'deleteLayer'; layerId: string; cascade?: boolean }
| { kind: 'setLayerSubscription'; layerId: string; subscription: LayerSubscription }
| { kind: 'setTravelSettings'; settings: TravelSettings }
| { kind: 'setTravelPlan'; itemId: string; plan: TravelPlan | null };

export type TravelMode = 'driving' | 'transit' | 'walking' | 'cycling';

export interface TravelSettings {
    enabled: boolean;
    defaultMode: TravelMode;
    homeAddress: string | null;
    workAddress: string | null;
}

export type TravelOrigin =
| { kind: 'auto' }
| { kind: 'home' }
| { kind: 'work' }
| { kind: 'custom'; address: string };

export interface TravelEstimateValue {
    minutes: number;
    provider: string;
    computedAtMs: number;
    originLabel: string;
    inputFingerprint: string;
}

export interface TravelPlan {
    mode: TravelMode;
    origin: TravelOrigin;
    estimate?: TravelEstimateValue | null;
}

export interface TravelEstimate {
    itemId: string;
    minutes: number;
    provider: string;
    originLabel: string;
    inputFingerprint: string;
    computedAtMs: number;
}

export type TravelRequestReason = 'missing' | 'inputsChanged' | 'stale';

export interface TravelRequest {
    itemId: string;
    destination: string;
    originAddress: string | null;
    originLabel: string;
    mode: TravelMode;
    arriveByUtc: string;
    inputFingerprint: string;
    reason: TravelRequestReason;
}

export interface TravelAuto {
    minutes: number;
    provider: string;
    originLabel: string;
    stale: boolean;
}

export interface TravelState {
    settings: TravelSettings;
    plans: Record<string, TravelPlan>;
}

export interface TravelApplyResult {
    accepted: string[];
    rejected: string[];
    mutation: EngineMutationResult;
}

export type SyncOperationKind = 'upsert' | 'delete';

export interface PendingSyncOperation {
    itemId: string;
    kind: SyncOperationKind;
    item: CalendarItem | null;
    deadlineMs: number;
}

export interface EngineMutationResult {
    undoLabel: string;
    affectedIds: string[];
    pendingSyncDeadlineMs: number | null;
    canUndo: boolean;
    canRedo: boolean;
    pendingSyncCount: number;
}

export interface BackupSummary {
    /** When it was made; null for a bare snapshot. */
    createdMs: number | null;
    eventCount: number;
    taskCount: number;
    calendarCount: number;
    /** First and last day with something on it, in the view zone. */
    firstDate: string | null;
    lastDate: string | null;
}

export interface Backup {
    fileName: string;
    text: string;
    summary: BackupSummary;
}

export interface RestoredBackup {
    summary: BackupSummary;
    /** What was there before, to keep as a file; null when there was nothing. */
    replaced: Backup | null;
}

export interface EngineSnapshot {
    version?: number;
    items: CalendarItem[];
    layers?: Layer[];
    preferences?: EnginePreferences | null;
    /** Persisted 5s sync-debounce queue (omitted when empty). */
    pendingSync?: PersistedPendingSync[];
    /** Personal auto-travel settings (omitted when default). */
    travelSettings?: TravelSettings;
    /** Personal per-item travel plans (omitted when empty). */
    travelPlans?: Record<string, TravelPlan>;
}

export interface PersistedPendingSync {
    itemId: string;
    baseline?: CalendarItem | null;
    deadlineMs: number;
}

export type EngineRequest =
| { method: 'listItems' }
| { method: 'listUnscheduled' }
| { method: 'getItem'; itemId: string }
| { method: 'projectDay'; date: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| { method: 'projectRange'; startDate: string; endDate: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| { method: 'projectMonth'; month: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| ({ method: 'setDeviceLocale' } & DeviceLocale)
| { method: 'listHolidayCalendars' }
| { method: 'listLayers' }
| { method: 'getPreferences' }
| { method: 'parseQuickAdd'; input: string; referenceLocal: string; viewTz: string }
| { method: 'applyCommand'; command: Command }
| { method: 'bulkShiftRemaining'; date: string; afterMinute: number; deltaMin: number; viewTz: string }
| { method: 'upcomingAlerts'; viewTz: string; leadMin: number; days: number }
| { method: 'searchItems'; query: string; viewTz: string; limit?: number }
| { method: 'adjustTime'; timeMode: TimeMode; viewTz: string } & TimeAdjustment
| { method: 'importIcs'; text: string; options?: ImportIcsOptions | null }
| { method: 'findTime'; viewTz: string; options?: FindTimeOptions }
| { method: 'tripPlan'; id: string; viewTz: string }
| { method: 'duplicateItem'; item: CalendarItem; newId: string }
| { method: 'exportIcs'; viewTz: string; options?: ExportIcsOptions }
| { method: 'undo' }
| { method: 'redo' }
| { method: 'flushDueSync' }
| { method: 'pendingSyncOperations' }
| { method: 'exportSnapshot' }
| { method: 'exportBackup'; viewTz: string }
| { method: 'inspectBackup'; text: string; viewTz: string }
| { method: 'restoreBackup'; text: string; viewTz: string }
| { method: 'getTravelState' }
| { method: 'planTravelRequests'; startDate: string; endDate: string; viewTz: string; forceItemId?: string }
| { method: 'applyTravelEstimates'; estimates: TravelEstimate[]; recordHistory?: boolean };



export class WasmEngine {
    free(): void;
    [Symbol.dispose](): void;
    applyCommand(command: Command, now_ms?: number | null): EngineMutationResult;
    applyTravelEstimates(estimates: TravelEstimate[], record_history?: boolean | null, now_ms?: number | null): TravelApplyResult;
    bulkShiftRemaining(date_str: string, after_minute: number, delta_min: number, view_tz: string, now_ms?: number | null): EngineMutationResult;
    canRedo(): boolean;
    canUndo(): boolean;
    /**
     * Additive coarse-grained entry point: takes an `EngineRequest` JSON string and returns the
     * JSON string of the corresponding result (same shapes as the per-method exports).
     */
    dispatchJson(request_json: string, now_ms?: number | null): string;
    exportSnapshotJson(): string;
    exportSnapshot(): EngineSnapshot;
    flushDueSync(now_ms?: number | null): PendingSyncOperation[];
    static fromSnapshot(snapshot: string | EngineSnapshot): WasmEngine;
    getItem(item_id: string): CalendarItem | null;
    getPreferences(): EnginePreferences;
    getTravelState(): TravelState;
    getVersion(): string;
    /**
     * Imports an iCalendar (`.ics`) document as one undoable, idempotent step.
     */
    importIcs(text: string, options: ImportIcsOptions | null | undefined, now_ms?: number | null): ImportIcsSummary;
    listItems(): CalendarItem[];
    /**
     * Stored plus implicit layers (calendar ids used by items without a stored layer).
     */
    listLayers(): Layer[];
    listUnscheduled(): CalendarItem[];
    constructor(initial_items?: CalendarItem[] | null);
    nextSyncDeadlineMs(): number | undefined;
    parseQuickAdd(input: string, reference_local: string, view_tz: string): ParsedQuickAdd;
    pendingSyncCount(): number;
    pendingSyncOperations(): PendingSyncOperation[];
    /**
     * Requests the host should look up now; also remembers the viewport so
     * `applyTravelEstimates` can validate fingerprints. `force_item_id` re-requests that plan
     * key even when fresh (user Refresh).
     */
    planTravelRequests(start_date: string, end_date: string, view_tz: string, now_ms?: number | null, force_item_id?: string | null): TravelRequest[];
    projectDay(date_str: string, view_tz: string, quiet_hours?: QuietHoursConfig | null, include_hidden_layers?: boolean): ProjectedDay;
    projectRange(start_date: string, end_date: string, view_tz: string, quiet_hours?: QuietHoursConfig | null, include_hidden_layers?: boolean): ProjectedRange;
    redo(now_ms?: number | null): EngineMutationResult | null;
    undo(now_ms?: number | null): EngineMutationResult | null;
}

export function parseQuickAdd(input: string, reference_local: string, view_tz: string): ParsedQuickAdd;

export function wasm_version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmengine_free: (a: number, b: number) => void;
    readonly parseQuickAdd: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly wasm_version: () => [number, number];
    readonly wasmengine_applyCommand: (a: number, b: any, c: number, d: number) => [number, number, number];
    readonly wasmengine_applyTravelEstimates: (a: number, b: any, c: number, d: number, e: number) => [number, number, number];
    readonly wasmengine_bulkShiftRemaining: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number];
    readonly wasmengine_canRedo: (a: number) => number;
    readonly wasmengine_canUndo: (a: number) => number;
    readonly wasmengine_dispatchJson: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly wasmengine_exportSnapshot: (a: number) => [number, number, number];
    readonly wasmengine_exportSnapshotJson: (a: number) => [number, number, number, number];
    readonly wasmengine_flushDueSync: (a: number, b: number, c: number) => [number, number, number];
    readonly wasmengine_fromSnapshot: (a: any) => [number, number, number];
    readonly wasmengine_getItem: (a: number, b: number, c: number) => [number, number, number];
    readonly wasmengine_getPreferences: (a: number) => [number, number, number];
    readonly wasmengine_getTravelState: (a: number) => [number, number, number];
    readonly wasmengine_getVersion: (a: number) => [number, number];
    readonly wasmengine_importIcs: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly wasmengine_listItems: (a: number) => [number, number, number];
    readonly wasmengine_listLayers: (a: number) => [number, number, number];
    readonly wasmengine_listUnscheduled: (a: number) => [number, number, number];
    readonly wasmengine_new: (a: any) => [number, number, number];
    readonly wasmengine_nextSyncDeadlineMs: (a: number) => [number, number];
    readonly wasmengine_parseQuickAdd: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly wasmengine_pendingSyncCount: (a: number) => number;
    readonly wasmengine_pendingSyncOperations: (a: number) => [number, number, number];
    readonly wasmengine_planTravelRequests: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => [number, number, number];
    readonly wasmengine_projectDay: (a: number, b: number, c: number, d: number, e: number, f: any, g: number) => [number, number, number];
    readonly wasmengine_projectRange: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: any, i: number) => [number, number, number];
    readonly wasmengine_redo: (a: number, b: number, c: number) => [number, number, number];
    readonly wasmengine_undo: (a: number, b: number, c: number) => [number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
