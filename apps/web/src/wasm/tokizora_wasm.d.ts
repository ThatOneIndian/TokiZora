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
    /** Show the days until it; absent: trips do, the rest does not. */
    countdown?: boolean | null;
    /** Pencilled in: holds its time, but may still change. */
    isTentative?: boolean;
    /** May be moved when the day runs late; absent: tasks may, events not. */
    isFlexible?: boolean | null;
    /** Rings like an alarm instead of a quiet notice. */
    isUrgent?: boolean;
    /** Something unscheduled meant for a week or month; `from` is any day in it. */
    bucket?: { span: BucketSpan; from: string } | null;
    /** When it was ticked off; kept by the engine. */
    completedAt?: string | null;
    /** Comes back this many days after it is done. Not together with `rrule`. */
    repeatAfterDays?: number | null;
    /** The year a yearly item counts from ("25th Birthday"). */
    startYear?: number | null;
    /** The trip (a `context` item) it was put on. */
    tripId?: string | null;
    tripRole?: 'lodging' | 'transit' | null;
    /** For a journey: where it leaves and where it arrives. */
    zones?: string[];
    /** Only handed out, never stored: the title to show instead of `title`. */
    displayTitle?: string;
    /** Only handed out: the same event in other calendars, shown as this one. */
    copies?: { itemId: string; calendarId: string; calendarName: string; colorHex?: string }[];
}

export type BucketSpan = 'week' | 'month';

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
    /** City id from `listCities` whose sun and moon are shown; absent shows none. */
    skyCity?: string | null;
    /** Golden hour from the horizon up instead of from a little below it. */
    goldenAboveHorizon?: boolean;
    /** Show an event once for every calendar that has it; normally copies are shown as one. */
    showEveryCopy?: boolean;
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
    /** Notice for items without their own; absent uses the app's setting, negative means no alert. */
    alertLeadMin?: number | null;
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
    /** `10:30 PST → 15:20 JST (+1)` for a journey between zones; show it in place of the times. */
    zoneLabel?: string;
}

export interface ProjectedDay {
    date: string;
    viewTz: string;
    contextRibbons: CalendarItem[];
    allDayItems: CalendarItem[];
    timedItems: ProjectedTimedItem[];
    quietHours: QuietHoursSummary;
    /** Minutes taken outside quiet hours, buffers included. */
    busyMin: number;
    /** How strongly to shade the day in a month: 0 (open) to 3 (full). */
    busyLevel: number;
    /** Absent when there are none. */
    dayNotes?: DayNote[];
}

export interface DayNote {
    id: string;
    date: string;
    text: string;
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
| 'template'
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
    zoneLabel?: string;
}

export interface TripDay {
    date: string;
    number: number;
    isToday: boolean;
    entries: TripEntry[];
    /** Where the night is spent, with its `displayTitle`. */
    stays?: CalendarItem[];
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
    /** Put on this trip but before or after its days; their date is in `until`. */
    outside?: TripEntry[];
}

export interface RunLate {
    moved: { itemId: string; title: string; fromLabel: string; toLabel: string }[];
    stoppedBy?: { itemId: string; title: string; startLabel: string };
    /** Plans that could move but stayed. */
    left: number;
    summary: string;
    /** Absent for a preview or when nothing moved. */
    result?: EngineMutationResult;
}

export interface TaskBuckets {
    thisWeek: CalendarItem[];
    thisMonth: CalendarItem[];
    later: CalendarItem[];
    someday: CalendarItem[];
}

export interface LogHit {
    item?: CalendarItem;
    note?: DayNote;
    title: string;
    date?: string;
    /** `4 months ago` */
    when: string;
    /** `Aug 12` */
    dateLabel: string;
    isRepeating: boolean;
}

/** Nearest to today first in each list. */
export interface LifeLog {
    last: LogHit[];
    upcoming: LogHit[];
    open: LogHit[];
}

export interface TrashLine {
    id: string;
    kind: 'item' | 'series' | 'occurrence' | 'following' | 'calendar' | 'dayNote';
    title: string;
    deletedMs: number;
    daysLeft: number;
    count: number;
    item?: CalendarItem;
    note?: DayNote;
}

export interface YearPlan {
    year: number;
    days: { date: string; busyLevel: number; holiday?: string; hasNote?: boolean }[];
    bars: { itemId: string; title: string; startDate: string; endDate: string; isTrip: boolean; lane: number; colorHex?: string }[];
    laneCount: number;
    marks: { itemId: string; title: string; date: string; isUrgent: boolean; colorHex?: string }[];
}

export interface Insights {
    startDate: string;
    endDate: string;
    totalMin: number;
    totalLabel: string;
    previousMin: number;
    /** Empty when there was nothing to compare with. */
    changeLabel: string;
    travelMin: number;
    travelLabel: string;
    tasksDone: number;
    days: { date: string; minutes: number; label: string }[];
    calendars: { calendarId: string; name: string; colorHex?: string; minutes: number; label: string; previousMin: number; share: number }[];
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
/** Updates a stored item, stores one occurrence of a series as its exception, or creates a new item. */
| { kind: 'saveItem'; item: CalendarItem; viewTz: string }
/** Deletes an item; one occurrence of a series (`occurrence`, when not stored) is cancelled instead. */
| { kind: 'removeItem'; itemId: string; occurrence?: CalendarItem | null; viewTz: string }
/** Moves an item by `deltaMin` minutes; one occurrence of a series becomes an exception. */
| { kind: 'nudgeItem'; itemId: string; occurrence?: CalendarItem | null; deltaMin: number; viewTz: string }
| { kind: 'scheduleItem'; itemId: string; timeMode: TimeMode }
| { kind: 'bulkShift'; itemIds: string[]; deltaMin: number }
| { kind: 'setPreferences'; preferences: EnginePreferences }
| { kind: 'upsertLayer'; layer: Layer }
| { kind: 'deleteLayer'; layerId: string; cascade?: boolean }
| { kind: 'setLayerSubscription'; layerId: string; subscription: LayerSubscription }
| { kind: 'upsertTemplate'; template: ItemTemplate }
| { kind: 'deleteTemplate'; templateId: string }
/** Takes an item off its time and into this week or month; without `span` it is just unscheduled. */
| { kind: 'setBucket'; itemId: string; span?: BucketSpan | null; viewTz: string }
| { kind: 'upsertDayNote'; note: DayNote }
| { kind: 'deleteDayNote'; noteId: string }
| { kind: 'restoreFromTrash'; trashId: string }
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

export interface SkyCity {
    id: string;
    name: string;
    country: string;
    tz: string;
    lat: number;
    lon: number;
}

/** Sun and moon of one day; `polar` says so when the sun does not rise or set. */
export interface SkyDay {
    date: string;
    moon: {
        phase: 'new' | 'waxingCrescent' | 'firstQuarter' | 'waxingGibbous' | 'full' | 'waningGibbous' | 'lastQuarter' | 'waningCrescent';
        name: string;
        /** Lit share of the disc, 0 to 1. */
        lit: number;
        isWaxing: boolean;
    };
    sunriseUtc?: string;
    sunsetUtc?: string;
    sunriseLabel?: string;
    sunsetLabel?: string;
    polar?: string;
    bands?: LightBand[];
}

export interface LightBand {
    kind: 'astronomical' | 'blue' | 'golden';
    name: string;
    isMorning: boolean;
    startUtc: string;
    endUtc: string;
    startLabel: string;
    endLabel: string;
}

/** What comes back each time with the same kind of plan; `/name` in Quick Add applies it. */
export interface ItemTemplate {
    id: string;
    /** Typed after the slash. Saving another template under the same name replaces it. */
    name: string;
    title: string;
    kind: ItemKind;
    calendarId?: string;
    time?: 'fixed' | 'floating' | 'allDay' | 'unscheduled';
    durationMin?: number | null;
    buffers?: Buffers;
    alertLeadMin?: number | null;
    isUrgent?: boolean;
    checklist?: string[];
    location?: string;
    notes?: string;
    colorHex?: string | null;
}

export interface Countdown {
    /** Ready to open; a repeating item comes as its next occurrence. */
    item: CalendarItem;
    date: string;
    days: number;
    /** `Today`, `Tomorrow` or `12 days`. */
    label: string;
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
    /** Templates by name (omitted when there are none). */
    templates?: ItemTemplate[];
    dayNotes?: DayNote[];
    /** Deletions of the last thirty days, each with all it takes to put it back. */
    trash?: TrashEntry[];
    /** What this device has in common with its account; kept as it is. */
    cloud?: { userId: string; [key: string]: unknown };
}

/** The records of an account, as in `tokizora_core::cloud`. `body` is null when it was deleted. */
export interface CloudRecord {
    kind: string;
    id: string;
    revision: number;
    body: Record<string, unknown> | null;
}

export interface CloudChange {
    kind: string;
    id: string;
    baseRevision: number;
    body: Record<string, unknown> | null;
}

export interface CloudReceipt {
    kind: string;
    id: string;
    revision: number;
}

export interface CloudPush {
    changes: CloudChange[];
    hasMore: boolean;
    /** Nothing yet: the last edit may still be undone. Ask again then. */
    notBeforeMs: number | null;
}

/** Changed here and elsewhere in ways that could not be combined; `mine` waits for the user's word. */
export interface CloudConflict {
    itemId: string;
    mine: CalendarItem;
    atMs: number;
}

export interface CloudStatus {
    userId: string | null;
    cursor: number;
    pendingCount: number;
    conflicts: CloudConflict[];
}

export interface CloudApplied {
    changed: boolean;
    conflictIds: string[];
}

export type CloudKeep = 'mine' | 'theirs' | 'both';

/** Kept as it is; show `listTrash` instead. */
export interface TrashEntry {
    id: string;
    deletedMs: number;
    [key: string]: unknown;
}

export interface PersistedPendingSync {
    itemId: string;
    baseline?: CalendarItem | null;
    deadlineMs: number;
}

/** An item that appears on no day because its dates, zone or rule are damaged. */
export interface UnreadableItem {
    id: string;
    title: string;
    /** Technical, for a log rather than for the user. */
    reason: string;
}

export type EngineRequest =
| { method: 'listItems' }
| { method: 'listUnscheduled' }
| { method: 'getItem'; itemId: string }
| { method: 'projectDay'; date: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| { method: 'projectRange'; startDate: string; endDate: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| { method: 'projectMonth'; month: string; viewTz: string; quietHours?: QuietHoursConfig | null; includeHiddenLayers?: boolean }
| ({ method: 'setDeviceLocale'; timeZone?: string } & DeviceLocale)
| { method: 'listHolidayCalendars' }
| { method: 'listLayers' }
| { method: 'getPreferences' }
| { method: 'parseQuickAdd'; input: string; referenceLocal: string; viewTz: string }
| { method: 'findEventsInText'; text: string; referenceLocal: string; viewTz: string }
| { method: 'applyCommand'; command: Command }
| { method: 'bulkShiftRemaining'; date: string; afterMinute: number; deltaMin: number; viewTz: string }
| { method: 'upcomingAlerts'; viewTz: string; leadMin: number; days: number }
| { method: 'searchItems'; query: string; viewTz: string; limit?: number }
| { method: 'adjustTime'; timeMode: TimeMode; viewTz: string } & TimeAdjustment
| { method: 'importIcs'; text: string; options?: ImportIcsOptions | null }
| { method: 'findTime'; viewTz: string; options?: FindTimeOptions }
| { method: 'formatSlots'; slots: { startUtc: string; endUtc: string }[]; viewTz: string; otherTz?: string | null }
| { method: 'tripPlan'; id: string; viewTz: string }
| { method: 'countdowns'; viewTz: string; limit?: number }
| { method: 'listCities' }
| { method: 'sky'; startDate: string; endDate: string; cityId?: string | null }
| { method: 'listTemplates' }
| { method: 'templateFromItem'; item: CalendarItem }
| { method: 'duplicateItem'; item: CalendarItem; newId: string }
| { method: 'duplicateTo'; item: CalendarItem; newId: string; date: string; startMin?: number | null; viewTz: string }
| { method: 'tripText'; id: string; viewTz: string; format?: 'text' | 'markdown' }
| { method: 'runLate'; date: string; afterMinute: number; deltaMin: number; viewTz: string; preview?: boolean }
| { method: 'taskBuckets'; viewTz: string }
| { method: 'searchLog'; query: string; viewTz: string; limit?: number }
| { method: 'listUnreadable' }
| { method: 'listTrash' }
| { method: 'cloudStatus' }
| { method: 'cloudLink'; userId: string }
| { method: 'cloudUnlink' }
| { method: 'cloudApply'; records: CloudRecord[]; cursor?: number | null }
| { method: 'cloudPush' }
| { method: 'cloudPushed'; sent: CloudChange[]; taken: CloudReceipt[] }
| { method: 'cloudResolve'; itemId: string; keep: CloudKeep; newId?: string }
| { method: 'purgeTrash'; all?: boolean; trashId?: string }
| { method: 'projectYear'; year: number; viewTz: string; calendarIds?: string[] | null }
| { method: 'insights'; startDate: string; endDate: string; viewTz: string }
| { method: 'skyLight'; date: string; viewTz: string; cityId?: string | null }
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
