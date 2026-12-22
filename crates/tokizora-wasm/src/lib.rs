use serde::de::DeserializeOwned;
use serde::Serialize;
use tokizora_core::{
    core_version, TravelEstimate, parse_quick_add as core_parse_quick_add, CalendarItem, CoreError, Command,
    EngineSnapshot, IcsImportSummary, ImportIcsOptions, ProjectionOptions, QuietHoursConfig,
    TokizoraEngine,
};
use wasm_bindgen::prelude::*;

const MAX_SAFE_JS_INTEGER: f64 = 9_007_199_254_740_991.0;

#[wasm_bindgen(typescript_custom_section)]
const TS_TYPES: &str = r#"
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
"#;

/// Maps a `CoreError` variant to its camelCase JS error `.kind` string.
pub fn core_error_kind(err: &CoreError) -> &'static str {
    match err {
        CoreError::InvalidTimeZone(_) => "invalidTimeZone",
        CoreError::InvalidTimestamp(_) => "invalidTimestamp",
        CoreError::InvalidDateTime(_) => "invalidDateTime",
        CoreError::InvalidDate(_) => "invalidDate",
        CoreError::InvalidTimeRange(_) => "invalidTimeRange",
        CoreError::InvalidRecurrenceRule(_) => "invalidRecurrenceRule",
        CoreError::ItemNotFound(_) => "itemNotFound",
        CoreError::InvalidCommand(_) => "invalidCommand",
        CoreError::ParseError(_) => "parseError",
        CoreError::SerializationError(_) => "serializationError",
        CoreError::InvalidIcs(_) => "invalidIcs",
        CoreError::InvalidBackup(_) => "invalidBackup",
        CoreError::LayerReadOnly { .. } => "layerReadOnly",
        CoreError::LayerNotFound(_) => "layerNotFound",
        CoreError::InvalidLayer(_) => "invalidLayer",
        CoreError::SeriesDaysFixed(_) => "seriesDaysFixed",
    }
}

/// Validates and converts an optional JS millisecond timestamp (`f64`) into `i64`.
pub fn resolve_now_ms(now_ms: Option<f64>) -> Result<i64, CoreError> {
    match now_ms {
        Some(v) => {
            if !v.is_finite() || !(-MAX_SAFE_JS_INTEGER..=MAX_SAFE_JS_INTEGER).contains(&v) {
                return Err(CoreError::InvalidCommand(format!(
                    "now_ms must be a finite safe integer millisecond timestamp, got {v}"
                )));
            }
            Ok(v.trunc() as i64)
        }
        None => Ok(default_now_ms()),
    }
}

/// Validates a JS number argument as an integer within `[min, max]`, preventing silent JS wraparound.
fn validate_js_int_range(value: f64, min: f64, max: f64, label: &str) -> Result<f64, JsValue> {
    if !value.is_finite() || value.fract() != 0.0 || !(min..=max).contains(&value) {
        return Err(make_js_error(
            "invalidArgument",
            &format!("{label} must be an integer between {min} and {max}, got {value}"),
        ));
    }
    Ok(value)
}

/// Validates `after_minute` from JS (`0..=65535`) before converting to `u16`.
pub fn resolve_after_minute(after_minute: f64) -> Result<u16, JsValue> {
    validate_js_int_range(after_minute, 0.0, u16::MAX as f64, "afterMinute").map(|v| v as u16)
}

/// Validates `delta_min` from JS (`i32::MIN..=i32::MAX`) before converting to `i32`.
pub fn resolve_delta_min(delta_min: f64) -> Result<i32, JsValue> {
    validate_js_int_range(delta_min, i32::MIN as f64, i32::MAX as f64, "deltaMin").map(|v| v as i32)
}

/// Thin JSON shim over `TokizoraEngine::dispatch_json` (shared with in-process hosts).
pub fn dispatch_json_with_now(
    engine: &mut TokizoraEngine,
    request_json: &str,
    now_ms: Option<f64>,
) -> Result<String, CoreError> {
    let ts = resolve_now_ms(now_ms)?;
    engine.dispatch_json(request_json, ts)
}

/// Thin shim over `TokizoraEngine::import_ics` (validates `now_ms` like every other mutation).
pub fn import_ics_with_now(
    engine: &mut TokizoraEngine,
    text: &str,
    options: &ImportIcsOptions,
    now_ms: Option<f64>,
) -> Result<IcsImportSummary, CoreError> {
    let ts = resolve_now_ms(now_ms)?;
    engine.import_ics(text, options, ts)
}

fn default_now_ms() -> i64 {
    #[cfg(target_arch = "wasm32")]
    {
        js_sys::Date::now().trunc() as i64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        0
    }
}

fn make_js_error(kind: &str, message: &str) -> JsValue {
    #[cfg(target_arch = "wasm32")]
    {
        let err = js_sys::Error::new(message);
        let _ = js_sys::Reflect::set(
            err.as_ref(),
            &JsValue::from_str("kind"),
            &JsValue::from_str(kind),
        );
        err.into()
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (kind, message);
        JsValue::UNDEFINED
    }
}

fn core_error_to_js(err: CoreError) -> JsValue {
    let kind = core_error_kind(&err);
    let message = err.to_string();
    make_js_error(kind, &message)
}

fn to_js_value<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsValue> {
    let serializer = serde_wasm_bindgen::Serializer::json_compatible();
    value
        .serialize(&serializer)
        .map_err(|e| core_error_to_js(CoreError::SerializationError(e.to_string())))
}

fn require_js_object(value: &JsValue, label: &str) -> Result<(), JsValue> {
    #[cfg(target_arch = "wasm32")]
    {
        if !value.is_object() || js_sys::Array::is_array(value) {
            return Err(make_js_error(
                "invalidArgument",
                &format!("{label} must be a plain object"),
            ));
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (value, label);
    }
    Ok(())
}

fn require_js_array(value: &JsValue, label: &str) -> Result<(), JsValue> {
    #[cfg(target_arch = "wasm32")]
    {
        if !js_sys::Array::is_array(value) {
            return Err(make_js_error(
                "invalidArgument",
                &format!("{label} must be an array"),
            ));
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (value, label);
    }
    Ok(())
}

fn from_js_value<T: DeserializeOwned>(value: JsValue, label: &str) -> Result<T, JsValue> {
    serde_wasm_bindgen::from_value(value)
        .map_err(|e| make_js_error("invalidArgument", &format!("invalid {label}: {e}")))
}

fn parse_quiet_hours(quiet_hours: JsValue) -> Result<QuietHoursConfig, JsValue> {
    if quiet_hours.is_undefined() || quiet_hours.is_null() {
        Ok(QuietHoursConfig::default())
    } else {
        require_js_object(&quiet_hours, "quietHours")?;
        from_js_value(quiet_hours, "quietHours")
    }
}

#[wasm_bindgen]
pub fn wasm_version() -> String {
    core_version().to_string()
}

#[wasm_bindgen(js_name = parseQuickAdd, unchecked_return_type = "ParsedQuickAdd")]
pub fn parse_quick_add(
    input: &str,
    reference_local: &str,
    view_tz: &str,
) -> Result<JsValue, JsValue> {
    let parsed = core_parse_quick_add(input, reference_local, view_tz).map_err(core_error_to_js)?;
    to_js_value(&parsed)
}

#[wasm_bindgen]
pub struct WasmEngine {
    inner: TokizoraEngine,
}

#[wasm_bindgen]
impl WasmEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(
        #[wasm_bindgen(unchecked_optional_param_type = "CalendarItem[] | null")]
        initial_items: JsValue,
    ) -> Result<WasmEngine, JsValue> {
        let inner = if initial_items.is_undefined() || initial_items.is_null() {
            TokizoraEngine::new()
        } else {
            require_js_array(&initial_items, "initialItems")?;
            let items: Vec<CalendarItem> = from_js_value(initial_items, "initialItems")?;
            TokizoraEngine::with_items(items)
        };
        Ok(Self { inner })
    }

    #[wasm_bindgen(js_name = fromSnapshot)]
    pub fn from_snapshot(
        #[wasm_bindgen(unchecked_param_type = "string | EngineSnapshot")] snapshot: JsValue,
    ) -> Result<WasmEngine, JsValue> {
        if snapshot.is_undefined() || snapshot.is_null() {
            return Err(make_js_error(
                "invalidArgument",
                "snapshot must be a JSON string or EngineSnapshot object",
            ));
        }

        let inner = if let Some(json) = snapshot.as_string() {
            TokizoraEngine::from_snapshot_json(&json).map_err(core_error_to_js)?
        } else {
            require_js_object(&snapshot, "snapshot")?;
            let parsed: EngineSnapshot = from_js_value(snapshot, "snapshot")?;
            TokizoraEngine::from_snapshot(parsed)
        };
        Ok(Self { inner })
    }

    #[wasm_bindgen(js_name = exportSnapshot, unchecked_return_type = "EngineSnapshot")]
    pub fn export_snapshot(&self) -> Result<JsValue, JsValue> {
        to_js_value(&self.inner.export_snapshot())
    }

    #[wasm_bindgen(js_name = exportSnapshotJson)]
    pub fn export_snapshot_json(&self) -> Result<String, JsValue> {
        self.inner.export_snapshot_json().map_err(core_error_to_js)
    }

    #[wasm_bindgen(js_name = getVersion)]
    pub fn get_version(&self) -> String {
        core_version().to_string()
    }

    #[wasm_bindgen(js_name = listItems, unchecked_return_type = "CalendarItem[]")]
    pub fn list_items(&self) -> Result<JsValue, JsValue> {
        to_js_value(self.inner.list_items())
    }

    #[wasm_bindgen(js_name = listUnscheduled, unchecked_return_type = "CalendarItem[]")]
    pub fn list_unscheduled(&self) -> Result<JsValue, JsValue> {
        to_js_value(&self.inner.list_unscheduled())
    }

    #[wasm_bindgen(js_name = getItem, unchecked_return_type = "CalendarItem | null")]
    pub fn get_item(&self, item_id: &str) -> Result<JsValue, JsValue> {
        match self.inner.get_item(item_id) {
            Some(item) => to_js_value(item),
            None => Ok(JsValue::NULL),
        }
    }

    #[wasm_bindgen(js_name = projectDay, unchecked_return_type = "ProjectedDay")]
    pub fn project_day(
        &self,
        date_str: &str,
        view_tz: &str,
        #[wasm_bindgen(unchecked_optional_param_type = "QuietHoursConfig | null")]
        quiet_hours: JsValue,
        #[wasm_bindgen(unchecked_optional_param_type = "boolean")] include_hidden_layers: Option<
            bool,
        >,
    ) -> Result<JsValue, JsValue> {
        let qh = parse_quiet_hours(quiet_hours)?;
        let day = self
            .inner
            .project_day_with(
                date_str,
                view_tz,
                qh,
                ProjectionOptions {
                    include_hidden_layers: include_hidden_layers.unwrap_or(false),
                },
            )
            .map_err(core_error_to_js)?;
        to_js_value(&day)
    }

    #[wasm_bindgen(js_name = projectRange, unchecked_return_type = "ProjectedRange")]
    pub fn project_range(
        &self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        #[wasm_bindgen(unchecked_optional_param_type = "QuietHoursConfig | null")]
        quiet_hours: JsValue,
        #[wasm_bindgen(unchecked_optional_param_type = "boolean")] include_hidden_layers: Option<
            bool,
        >,
    ) -> Result<JsValue, JsValue> {
        let qh = parse_quiet_hours(quiet_hours)?;
        let range = self
            .inner
            .project_range_with(
                start_date,
                end_date,
                view_tz,
                qh,
                ProjectionOptions {
                    include_hidden_layers: include_hidden_layers.unwrap_or(false),
                },
            )
            .map_err(core_error_to_js)?;
        to_js_value(&range)
    }

    /// Stored plus implicit layers (calendar ids used by items without a stored layer).
    #[wasm_bindgen(js_name = listLayers, unchecked_return_type = "Layer[]")]
    pub fn list_layers(&self) -> Result<JsValue, JsValue> {
        to_js_value(&self.inner.list_layers())
    }

    #[wasm_bindgen(js_name = getPreferences, unchecked_return_type = "EnginePreferences")]
    pub fn get_preferences(&self) -> Result<JsValue, JsValue> {
        to_js_value(self.inner.preferences())
    }

    #[wasm_bindgen(js_name = parseQuickAdd, unchecked_return_type = "ParsedQuickAdd")]
    pub fn parse_quick_add(
        &self,
        input: &str,
        reference_local: &str,
        view_tz: &str,
    ) -> Result<JsValue, JsValue> {
        let parsed = self.inner.parse_quick_add(input, reference_local, view_tz).map_err(core_error_to_js)?;
        to_js_value(&parsed)
    }

    #[wasm_bindgen(js_name = applyCommand, unchecked_return_type = "EngineMutationResult")]
    pub fn apply_command(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Command")] command: JsValue,
        now_ms: Option<f64>,
    ) -> Result<JsValue, JsValue> {
        require_js_object(&command, "command")?;
        let cmd: Command = from_js_value(command, "command")?;
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        let res = self.inner.apply(cmd, ts).map_err(core_error_to_js)?;
        to_js_value(&res)
    }

    #[wasm_bindgen(js_name = bulkShiftRemaining, unchecked_return_type = "EngineMutationResult")]
    pub fn bulk_shift_remaining(
        &mut self,
        date_str: &str,
        after_minute: f64,
        delta_min: f64,
        view_tz: &str,
        now_ms: Option<f64>,
    ) -> Result<JsValue, JsValue> {
        let after_min = resolve_after_minute(after_minute)?;
        let delta = resolve_delta_min(delta_min)?;
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        let res = self
            .inner
            .bulk_shift_remaining(date_str, after_min, delta, view_tz, ts)
            .map_err(core_error_to_js)?;
        to_js_value(&res)
    }

    /// Imports an iCalendar (`.ics`) document as one undoable, idempotent step.
    #[wasm_bindgen(js_name = importIcs, unchecked_return_type = "ImportIcsSummary")]
    pub fn import_ics(
        &mut self,
        text: &str,
        #[wasm_bindgen(unchecked_param_type = "ImportIcsOptions | null | undefined")]
        options: Option<JsValue>,
        now_ms: Option<f64>,
    ) -> Result<JsValue, JsValue> {
        let opts: ImportIcsOptions = match options {
            Some(o) if !o.is_undefined() && !o.is_null() => {
                require_js_object(&o, "options")?;
                from_js_value(o, "options")?
            }
            _ => ImportIcsOptions::default(),
        };
        let summary =
            import_ics_with_now(&mut self.inner, text, &opts, now_ms).map_err(core_error_to_js)?;
        to_js_value(&summary)
    }

    #[wasm_bindgen(js_name = undo, unchecked_return_type = "EngineMutationResult | null")]
    pub fn undo(&mut self, now_ms: Option<f64>) -> Result<JsValue, JsValue> {
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        match self.inner.undo(ts) {
            Some(res) => to_js_value(&res),
            None => Ok(JsValue::NULL),
        }
    }

    #[wasm_bindgen(js_name = redo, unchecked_return_type = "EngineMutationResult | null")]
    pub fn redo(&mut self, now_ms: Option<f64>) -> Result<JsValue, JsValue> {
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        match self.inner.redo(ts) {
            Some(res) => to_js_value(&res),
            None => Ok(JsValue::NULL),
        }
    }

    #[wasm_bindgen(js_name = flushDueSync, unchecked_return_type = "PendingSyncOperation[]")]
    pub fn flush_due_sync(&mut self, now_ms: Option<f64>) -> Result<JsValue, JsValue> {
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        let ops = self.inner.flush_due_sync(ts);
        to_js_value(&ops)
    }

    #[wasm_bindgen(js_name = pendingSyncOperations, unchecked_return_type = "PendingSyncOperation[]")]
    pub fn pending_sync_operations(&self) -> Result<JsValue, JsValue> {
        let ops = self.inner.pending_sync_operations();
        to_js_value(&ops)
    }

    /// Additive coarse-grained entry point: takes an `EngineRequest` JSON string and returns the
    /// JSON string of the corresponding result (same shapes as the per-method exports).
    #[wasm_bindgen(js_name = dispatchJson)]
    pub fn dispatch_json(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "string")] request_json: &str,
        now_ms: Option<f64>,
    ) -> Result<String, JsValue> {
        dispatch_json_with_now(&mut self.inner, request_json, now_ms).map_err(core_error_to_js)
    }

    #[wasm_bindgen(js_name = getTravelState, unchecked_return_type = "TravelState")]
    pub fn get_travel_state(&self) -> Result<JsValue, JsValue> {
        to_js_value(&self.inner.travel_state())
    }

    /// Requests the host should look up now; also remembers the viewport so
    /// `applyTravelEstimates` can validate fingerprints. `force_item_id` re-requests that plan
    /// key even when fresh (user Refresh).
    #[wasm_bindgen(js_name = planTravelRequests, unchecked_return_type = "TravelRequest[]")]
    pub fn plan_travel_requests(
        &mut self,
        start_date: &str,
        end_date: &str,
        view_tz: &str,
        now_ms: Option<f64>,
        force_item_id: Option<String>,
    ) -> Result<JsValue, JsValue> {
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        let requests = self
            .inner
            .plan_travel_requests_tracked_with(
                start_date,
                end_date,
                view_tz,
                ts,
                force_item_id.as_deref(),
            )
            .map_err(core_error_to_js)?;
        to_js_value(&requests)
    }

    #[wasm_bindgen(js_name = applyTravelEstimates, unchecked_return_type = "TravelApplyResult")]
    pub fn apply_travel_estimates(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "TravelEstimate[]")] estimates: JsValue,
        record_history: Option<bool>,
        now_ms: Option<f64>,
    ) -> Result<JsValue, JsValue> {
        require_js_array(&estimates, "estimates")?;
        let list: Vec<TravelEstimate> = from_js_value(estimates, "estimates")?;
        let ts = resolve_now_ms(now_ms).map_err(core_error_to_js)?;
        let res = self
            .inner
            .apply_travel_estimates(list, record_history.unwrap_or(false), ts)
            .map_err(core_error_to_js)?;
        to_js_value(&res)
    }

    #[wasm_bindgen(js_name = canUndo)]
    pub fn can_undo(&self) -> bool {
        self.inner.can_undo()
    }

    #[wasm_bindgen(js_name = canRedo)]
    pub fn can_redo(&self) -> bool {
        self.inner.can_redo()
    }

    #[wasm_bindgen(js_name = pendingSyncCount)]
    pub fn pending_sync_count(&self) -> usize {
        self.inner.pending_sync_count()
    }

    #[wasm_bindgen(js_name = nextSyncDeadlineMs)]
    pub fn next_sync_deadline_ms(&self) -> Option<f64> {
        self.inner.next_sync_deadline_ms().map(|ms| ms as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokizora_core::{Buffers, ItemKind, SyncState, TimeMode};

    #[test]
    fn dispatch_json_shim_roundtrips_and_validates_now_ms() {
        let mut engine = TokizoraEngine::new();
        let req = r#"{"method":"applyCommand","command":{"kind":"createItem","item":{"id":"a","kind":"task","title":"A","syncState":"clean"}}}"#;
        let out = dispatch_json_with_now(&mut engine, req, Some(10_000.0)).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["pendingSyncDeadlineMs"], 15_000);
        assert_eq!(
            dispatch_json_with_now(&mut engine, r#"{"method":"getItem","itemId":"zzz"}"#, None)
                .unwrap(),
            "null"
        );
        assert!(matches!(
            dispatch_json_with_now(&mut engine, r#"{"method":"undo"}"#, Some(f64::NAN)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            dispatch_json_with_now(&mut engine, "{", None),
            Err(CoreError::SerializationError(_))
        ));
    }

    #[test]
    fn travel_requests_roundtrip_through_dispatch_shim() {
        let mut engine = TokizoraEngine::from_snapshot_json(
            r#"{"items":[{"id":"b","kind":"event","title":"Lunch","location":"Cafe","timeMode":{"kind":"fixedUtc","startUtc":"2030-04-10T19:00:00Z","endUtc":"2030-04-10T20:00:00Z"},"syncState":"clean"}],"travelSettings":{"enabled":true,"homeAddress":"Home"},"travelPlans":{"b":{"mode":"walking","origin":{"kind":"home"}}}}"#,
        )
        .unwrap();
        let req = r#"{"method":"planTravelRequests","startDate":"2030-04-10","endDate":"2030-04-10","viewTz":"UTC"}"#;
        let out = dispatch_json_with_now(&mut engine, req, Some(1_000.0)).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v[0]["itemId"], "b");
        assert_eq!(v[0]["originAddress"], "Home");
        assert_eq!(v[0]["reason"], "missing");
        let state = dispatch_json_with_now(&mut engine, r#"{"method":"getTravelState"}"#, None).unwrap();
        assert!(state.contains("\"walking\""));
    }

    #[test]
    fn import_ics_shim_imports_validates_now_and_maps_errors() {
        let ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Work\r\nBEGIN:VEVENT\r\nUID:a@x\r\nSUMMARY:Sync\r\nDTSTART:20260410T160000Z\r\nDTEND:20260410T170000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        // Imported items are local-only; opt in so the sync debounce is observable.
        let mut engine = TokizoraEngine::from_snapshot_json(
            r#"{"items":[],"preferences":{"syncLocalOnlyItems":true}}"#,
        )
        .unwrap();
        let opts = ImportIcsOptions::default();
        let s = import_ics_with_now(&mut engine, ics, &opts, Some(10_000.0)).unwrap();
        assert_eq!((s.imported, s.updated, s.skipped), (1, 0, 0));
        assert_eq!(s.layer_name, "Work");
        assert_eq!(s.mutation.pending_sync_deadline_ms, Some(15_000));
        let again = import_ics_with_now(&mut engine, ics, &opts, Some(20_000.0)).unwrap();
        assert_eq!((again.imported, again.updated, again.skipped), (0, 0, 1));
        assert!(matches!(
            import_ics_with_now(&mut engine, ics, &opts, Some(f64::NAN)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            import_ics_with_now(&mut engine, "garbage", &opts, None),
            Err(CoreError::InvalidIcs(_))
        ));
        // Same entry point through the coarse-grained JSON dispatcher.
        let req = serde_json::json!({"method":"importIcs","text":ics,"options":{"calendarName":"X"}});
        let out = dispatch_json_with_now(&mut engine, &req.to_string(), Some(30_000.0)).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["skipped"], 1);
        assert_eq!(v["layerName"], "Work");
    }

    #[test]
    fn wasm_version_matches_core_version() {
        assert_eq!(wasm_version(), core_version());
        assert!(!wasm_version().is_empty());
    }

    #[test]
    fn resolve_now_ms_valid_and_invalid_bounds() {
        assert_eq!(resolve_now_ms(None).unwrap(), 0);
        assert_eq!(resolve_now_ms(Some(0.0)).unwrap(), 0);
        assert_eq!(resolve_now_ms(Some(-0.0)).unwrap(), 0);
        assert_eq!(resolve_now_ms(Some(1_700_000_000_123.9)).unwrap(), 1_700_000_000_123);
        assert_eq!(resolve_now_ms(Some(MAX_SAFE_JS_INTEGER)).unwrap(), 9_007_199_254_740_991);
        assert_eq!(
            resolve_now_ms(Some(-MAX_SAFE_JS_INTEGER)).unwrap(),
            -9_007_199_254_740_991
        );

        assert!(matches!(
            resolve_now_ms(Some(f64::NAN)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            resolve_now_ms(Some(f64::INFINITY)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            resolve_now_ms(Some(f64::NEG_INFINITY)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            resolve_now_ms(Some(MAX_SAFE_JS_INTEGER + 1.0)),
            Err(CoreError::InvalidCommand(_))
        ));
        assert!(matches!(
            resolve_now_ms(Some(-MAX_SAFE_JS_INTEGER - 1.0)),
            Err(CoreError::InvalidCommand(_))
        ));
    }

    #[test]
    fn resolve_bulk_shift_numeric_args_bounds() {
        assert_eq!(resolve_after_minute(0.0).unwrap(), 0);
        assert_eq!(resolve_after_minute(1440.0).unwrap(), 1440);
        assert_eq!(resolve_after_minute(u16::MAX as f64).unwrap(), u16::MAX);
        assert!(resolve_after_minute(-1.0).is_err());
        assert!(resolve_after_minute(65536.0).is_err());
        assert!(resolve_after_minute(10.5).is_err());
        assert!(resolve_after_minute(f64::NAN).is_err());
        assert!(resolve_after_minute(f64::INFINITY).is_err());

        assert_eq!(resolve_delta_min(-30.0).unwrap(), -30);
        assert_eq!(resolve_delta_min(i32::MAX as f64).unwrap(), i32::MAX);
        assert_eq!(resolve_delta_min(i32::MIN as f64).unwrap(), i32::MIN);
        assert!(resolve_delta_min(1.5).is_err());
        assert!(resolve_delta_min((i32::MAX as f64) + 1.0).is_err());
        assert!(resolve_delta_min((i32::MIN as f64) - 1.0).is_err());
        assert!(resolve_delta_min(f64::NAN).is_err());
        assert!(resolve_delta_min(f64::NEG_INFINITY).is_err());
    }

    #[test]
    fn core_error_kind_maps_all_variants() {
        assert_eq!(
            core_error_kind(&CoreError::InvalidTimeZone("x".into())),
            "invalidTimeZone"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidTimestamp("x".into())),
            "invalidTimestamp"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidDateTime("x".into())),
            "invalidDateTime"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidDate("x".into())),
            "invalidDate"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidTimeRange("x".into())),
            "invalidTimeRange"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidRecurrenceRule("x".into())),
            "invalidRecurrenceRule"
        );
        assert_eq!(
            core_error_kind(&CoreError::ItemNotFound("x".into())),
            "itemNotFound"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidCommand("x".into())),
            "invalidCommand"
        );
        assert_eq!(
            core_error_kind(&CoreError::ParseError("x".into())),
            "parseError"
        );
        assert_eq!(
            core_error_kind(&CoreError::SerializationError("x".into())),
            "serializationError"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidIcs("x".into())),
            "invalidIcs"
        );
        assert_eq!(
            core_error_kind(&CoreError::LayerReadOnly {
                layer_id: "trip".into(),
                role: tokizora_core::LayerRole::FreeBusy,
            }),
            "layerReadOnly"
        );
        assert_eq!(
            core_error_kind(&CoreError::LayerNotFound("x".into())),
            "layerNotFound"
        );
        assert_eq!(
            core_error_kind(&CoreError::InvalidLayer("x".into())),
            "invalidLayer"
        );
    }

    #[test]
    fn engine_snapshot_and_command_json_contracts() {
        let mut engine = TokizoraEngine::new();
        let now_ms = resolve_now_ms(Some(1_700_000_000_000.0)).unwrap();

        let create_cmd_json = r#"{
            "kind": "createItem",
            "item": {
                "id": "ev-1",
                "kind": "event",
                "title": "Dentist",
                "syncState": "clean",
                "timeMode": {
                    "kind": "floatingLocal",
                    "startLocal": "2026-04-10T14:00:00",
                    "endLocal": "2026-04-10T15:00:00",
                    "originTz": "America/Los_Angeles"
                },
                "buffers": {
                    "prepMin": 10,
                    "travelMin": 25,
                    "recoveryMin": 0
                }
            }
        }"#;
        let cmd: Command = serde_json::from_str(create_cmd_json).unwrap();
        let res = engine.apply(cmd, now_ms).unwrap();
        assert_eq!(res.pending_sync_deadline_ms, Some(1_700_000_005_000));
        assert!(engine.can_undo());
        assert!(!engine.can_redo());

        let snapshot_json = engine.export_snapshot_json().unwrap();
        let restored = TokizoraEngine::from_snapshot_json(&snapshot_json).unwrap();
        assert_eq!(restored.list_items().len(), 1);
        assert_eq!(restored.get_item("ev-1").unwrap().title, "Dentist");
        assert_eq!(
            restored.get_item("ev-1").unwrap().buffers,
            Buffers {
                prep_min: 10,
                travel_min: 25,
                recovery_min: 0,
            }
        );

        let parsed = core_parse_quick_add(
            "Dentist Thu 2pm 1h +25m drive floating",
            "2026-04-06T09:00:00",
            "America/Los_Angeles",
        )
        .unwrap();
        assert_eq!(parsed.draft.kind, ItemKind::Event);
        assert_eq!(parsed.draft.sync_state, SyncState::LocalOnly);
        assert!(matches!(
            parsed.draft.time_mode,
            TimeMode::FloatingLocal { .. }
        ));
    }
}
