import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CoreBridge,
  DEFAULT_PREFERENCES,
  MAX_SECONDARY_TIMEZONES,
  TauriCoreTransport,
  isTauriRuntime,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type BackupSummary,
  type CalendarItem,
  type Command,
  type DeviceLocale,
  type EngineMutationResult,
  type EnginePreferences,
  type HolidayCalendar,
  type HolidayCountry,
  type Layer,
  type LayerSubscription,
  type ParsedQuickAdd,
  type ProjectedRange,
  type QuietHoursConfig,
  type ReplacedBackup,
  type ExportIcsOptions,
  type FindTimeOptions,
  type TripPlan,
  type OpenTime,
  type SeriesScope,
  type StartupRecovery,
  type ThemeChoice,
  type ThemeMode,
  type TimeAdjustment,
  type TravelMode,
  type TravelPlan,
  type TravelSettings,
  type TravelState,
  type UserPreferences,
  type ViewMode,
  type ViewSwitch,
  type WeekStart,
  type AskMethod,
  type AskRequest,
  type EngineAnswers,
} from '../bridge';
import { computeToastExpiryMs } from '../utils/toast';
import { describeEngineError } from '../utils/engineErrors';
import { desktopShell } from '../desktop/shell';
import { downloadFile, downloadIcs } from '../utils/icsExport';
import { describeBackup } from '../utils/backupText';
import { doneNote, followOnOf } from '../utils/doneNote';
import { runIcsImport, type IcsFileLike, type ImportReport } from '../utils/icsImport';
import { setClock } from '../utils/clock';
import { claimFirstRun, hasNoSavedCalendar } from '../utils/firstRun';
import { sameLocale } from '../utils/deviceLocale';
import { useDrawnTheme } from './useDrawnTheme';
import { stampOriginTz } from '../utils/recurrenceTz';
import {
  friendlyUndoLabel,
  isNoopPreferencePatch,
  patchSubscription,
  setPreferencesCommand,
} from '../utils/layers';
import {
  MockTravelProvider,
  TravelRunner,
  type TravelRunnerState,
} from '../travel';
import { getAnchorDateString } from '../data/defaults';
import {
  addDays,
  buildTimeModeForSlot,
  createItemId,
  getNowInTimeZone,
  addMonths,
  getWeekDates,
} from '../utils/dates';
import {
  applyDeleteItemOpAsync,
  applyNudgeItemOpAsync,
  applyToggleCompleteOpAsync,
  applyUpdateItemOpAsync,
} from '../utils/occurrenceOps';

export const PX_PER_HOUR = 64;
export const QUIET_SEAM_PX = 28;
export const QUIET_START_MIN = 0;
export const QUIET_END_MIN = 360;

export interface ActiveToast {
  id: string;
  undoLabel: string;
  affectedCount: number;
  deadlineMs: number | null;
  createdAtMs: number;
  /**
   * `error` toasts (Warm Coral) explain why nothing changed; `info` ones report something that is
   * not a change. Neither carries an Undo.
   */
  tone?: 'info' | 'error';
  detail?: string;
}

/** How long the saved-data recovery notice stays up (error toasts show no countdown). */
export const RECOVERY_TOAST_VISIBLE_MS = 15_000;

/** Coral notice shown when saved data could not be loaded and was backed up instead. */
export function buildRecoveryToast(recovery: StartupRecovery, nowMs: number): ActiveToast {
  return {
    id: `toast-recovery-${nowMs}`,
    undoLabel: "Couldn't open your saved calendar",
    detail: recovery.persistenceEnabled
      ? 'Your original data is kept safely in a backup. Starting with an empty calendar.'
      : "Your original data was left untouched. Changes in this session won't be saved.",
    tone: 'error',
    affectedCount: 0,
    deadlineMs: nowMs + RECOVERY_TOAST_VISIBLE_MS,
    createdAtMs: nowMs,
  };
}

/** Said once at the start when some items are left out because their dates are damaged. */
export function buildDamagedToast(count: number, nowMs: number): ActiveToast {
  return {
    id: `toast-damaged-${nowMs}`,
    undoLabel: count === 1 ? '1 item can’t be shown' : `${count} items can’t be shown`,
    detail: 'The date is damaged. See Settings, Damaged items.',
    tone: 'info',
    affectedCount: 0,
    deadlineMs: nowMs + RECOVERY_TOAST_VISIBLE_MS,
    createdAtMs: nowMs,
  };
}

export const DEFAULT_ENGINE_PREFERENCES: EnginePreferences = {
  syncLocalOnlyItems: false,
  defaultRecurrenceTzMode: 'origin',
};

export const DEFAULT_TRAVEL_STATE: TravelState = {
  settings: {
    enabled: false,
    defaultMode: 'driving',
    homeAddress: null,
    workAddress: null,
  },
  plans: {},
};

const IDLE_TRAVEL_RUNNER: TravelRunnerState = {
  status: 'idle',
  noOriginItemIds: [],
  error: null,
  stale: false,
  retryAtMs: null,
  consecutiveFailures: 0,
  lastRunAtMs: null,
};

/** Personal auto-travel state and actions (docs/TRAVEL.md). Transport-agnostic. */
export interface TravelController {
  settings: TravelSettings;
  plans: Record<string, TravelPlan>;
  runner: TravelRunnerState;
  /** Provider id shown in the UI ("mock" is labelled demo). */
  providerId: string;
  /** Merges into the settings as one undoable step; enabling also fetches estimates. */
  setSettings: (
    patch: Partial<TravelSettings>,
  ) => Promise<EngineMutationResult | null>;
  /** Enables/configures (`plan`) or disables (`null`) auto travel for a plan key. */
  setPlan: (
    planKey: string,
    plan: TravelPlan | null,
  ) => Promise<EngineMutationResult | null>;
  /** User Refresh of one plan key: re-requested even when fresh; one undoable step. */
  refresh: (planKey: string) => Promise<void>;
}

/** Backing up and restoring the whole calendar (docs/DESKTOP.md, Backup). */
export interface BackupController {
  /** A download on the web; a copy in `backups/` and the chosen folder on the Mac. */
  backUpNow: () => Promise<boolean>;
  /** Reads a file and says what is in it, or null after telling the user why it cannot be used. */
  inspect: (
    read: () => Promise<string>,
  ) => Promise<{ text: string; summary: BackupSummary } | null>;
  /** Replaces the calendar. Everything shown is refreshed; false (with the reason shown) if nothing changed. */
  restore: (text: string) => Promise<boolean>;
  /** What the last restore replaced, to bring back. */
  replaced: () => Promise<ReplacedBackup | null>;
  /** Shows why something around backups failed. */
  report: (err: unknown, title: string) => void;
}

export type { TravelMode };

export interface UseTokizoraEngineResult {
  travel: TravelController;
  backup: BackupController;
  bridge: CoreBridge | null;
  runtime: 'wasm' | 'tauri';
  loading: boolean;
  error: string | null;
  preferences: UserPreferences;
  anchorDate: string;
  todayDateStr: string;
  nowMinuteOfDay: number;
  revision: number;
  projectedRange: ProjectedRange | null;
  unscheduledItems: CalendarItem[];
  allItems: CalendarItem[];
  canUndo: boolean;
  canRedo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  activeToast: ActiveToast | null;
  /** Stored plus implicit layers (always includes hidden ones, for the Calendars panel). */
  layers: Layer[];
  /** The built-in holiday calendars and whether each is on. */
  holidayCalendars: HolidayCalendar[];
  enginePreferences: EnginePreferences;
  /** What the device says about weeks and the clock (the engine's labels follow `hour12`). */
  deviceLocale: DeviceLocale;
  /** The choice in Settings, else the device's. */
  weekStart: WeekStart;
  /** Latest finished .ics import, shown in the result sheet until dismissed. */
  importReport: ImportReport | null;
  importing: boolean;
  importIcsFile: (file: IcsFileLike) => Promise<ImportReport | null>;
  dismissImportReport: () => void;
  setEnginePreferences: (
    patch: Partial<EnginePreferences>,
  ) => Promise<EngineMutationResult | null>;
  /** Sets one yes/no view choice (`preferences.switches`, else its default). */
  setSwitch: (name: ViewSwitch, on: boolean) => void;
  /** Applies a layer command; engine rejections become an error toast (never thrown). */
  applyLayerCommand: (command: Command) => Promise<EngineMutationResult | null>;
  /**
   * Read-modify-write of one layer's local subscription against the engine's current state,
   * so quick successive taps (mute, then colour) never overwrite each other with a stale copy.
   */
  patchLayerSubscription: (
    layerId: string,
    patch: Partial<LayerSubscription>,
  ) => Promise<EngineMutationResult | null>;
  /** Asks the engine for anything in `EngineAnswers`; null (with the reason shown) when it refuses. */
  ask: <M extends AskMethod>(request: AskRequest<M>) => Promise<EngineAnswers[M] | null>;
  /** The same, but rejects: for work in the background, which has its own way to say so. */
  askQuietly: <M extends AskMethod>(request: AskRequest<M>) => Promise<EngineAnswers[M]>;
  /** Empties this device's calendar, for good. */
  clearCalendar: () => Promise<void>;
  /** Runs any command as one undo step; `note` replaces the words of its undo note. */
  run: (command: Command, note?: string) => Promise<EngineMutationResult | null>;
  /** Shows what a change did, with Undo, and reads everything again. */
  showChange: (res: EngineMutationResult, note?: string, detail?: string) => void;
  /** A short note without Undo ("Copied"). */
  showInfo: (title: string, detail?: string) => void;
  showError: (err: unknown) => void;
  /** Re-reads the engine after a change made outside this window (desktop quick panel). */
  refresh: () => void;
  goPrev: () => void;
  goNext: () => void;
  goToday: () => void;
  selectDate: (dateStr: string) => void;
  setViewMode: (mode: ViewMode) => void;
  setViewTz: (tz: string) => void;
  setSecondaryTimeZones: (tzs: string[]) => void;
  toggleSecondaryTimeZone: (tz: string) => void;
  swapPrimaryWithSecondary: (tz: string) => void;
  /** The theme that is drawn: the chosen one, or what "Dynamic sky" shows now. */
  drawnTheme: ThemeMode;
  /** Switches between the two fixed themes, from "Dynamic sky" to the opposite of what is shown. */
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeChoice) => void;
  /** True once, on a calendar that has just been made: the setup sheet is open. */
  setupPending: boolean;
  /** Leaves setup (Done or Skip). A patch is stored as the starting point, with nothing to undo. */
  finishSetup: (patch: Partial<EnginePreferences>) => Promise<void>;
  toggleQuietHours: () => void;
  toggleTbdDrawer: () => void;
  createItem: (item: CalendarItem) => Promise<EngineMutationResult | null>;
  updateItem: (item: CalendarItem) => Promise<EngineMutationResult | null>;
  deleteItem: (
    itemId: string,
    occurrenceFallback?: CalendarItem,
  ) => Promise<EngineMutationResult | null>;
  editSeries: (
    base: CalendarItem,
    item: CalendarItem,
    scope: SeriesScope,
  ) => Promise<EngineMutationResult | null>;
  deleteFollowing: (occurrence: CalendarItem) => Promise<EngineMutationResult | null>;
  adjustItem: (item: CalendarItem, by: TimeAdjustment) => Promise<CalendarItem | null>;
  findTime: (options: FindTimeOptions) => Promise<OpenTime[]>;
  /** A trip day by day; null once it is gone. */
  tripPlan: (id: string) => Promise<TripPlan | null>;
  /** A fresh copy for the form; nothing is saved yet. */
  duplicateItem: (item: CalendarItem) => Promise<CalendarItem | null>;
  /** Saves calendars, or one item, as an `.ics` file. */
  exportIcs: (options?: ExportIcsOptions) => Promise<void>;
  scheduleItemOnGrid: (
    itemId: string,
    dateStr: string,
    startMin: number,
    durationMin?: number,
    modeKind?: 'fixedUtc' | 'floatingLocal',
  ) => Promise<EngineMutationResult | null>;
  nudgeItem: (
    itemId: string,
    deltaMin: number,
    occurrenceFallback?: CalendarItem,
  ) => Promise<EngineMutationResult | null>;
  toggleComplete: (
    itemId: string,
    occurrenceFallback?: CalendarItem,
  ) => Promise<EngineMutationResult | null>;
  bulkShiftToday: (deltaMin: number) => Promise<EngineMutationResult | null>;
  undo: () => Promise<EngineMutationResult | null>;
  redo: () => Promise<EngineMutationResult | null>;
  parseQuickAdd: (
    input: string,
    entryTz?: string,
  ) => ParsedQuickAdd | null | Promise<ParsedQuickAdd | null>;
  dismissToast: () => void;
}

export interface EngineViewSnapshot {
  projectedRange: ProjectedRange | null;
  unscheduledItems: CalendarItem[];
  allItems: CalendarItem[];
  canUndo: boolean;
  canRedo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  layers: Layer[];
  holidayCalendars: HolidayCalendar[];
  enginePreferences: EnginePreferences;
  travel: TravelState;
  /** What the labels in `projectedRange` were written for. */
  locale: DeviceLocale;
  weekStart: WeekStart;
}

/** What a delete note says besides its undo: nothing is gone for thirty days. */
const TRASH_DETAIL = 'Moved to Trash';

const DEFAULT_LOCALE: DeviceLocale = { hour12: false, weekStart: 'monday' };

const EMPTY_VIEW_SNAPSHOT: EngineViewSnapshot = {
  projectedRange: null,
  unscheduledItems: [],
  allItems: [],
  canUndo: false,
  canRedo: false,
  pendingSyncCount: 0,
  nextSyncDeadlineMs: null,
  layers: [],
  holidayCalendars: [],
  enginePreferences: DEFAULT_ENGINE_PREFERENCES,
  travel: DEFAULT_TRAVEL_STATE,
  locale: DEFAULT_LOCALE,
  weekStart: DEFAULT_LOCALE.weekStart,
};

function stepPeriod(date: string, viewMode: ViewMode, direction: 1 | -1): string {
  if (viewMode === 'month' || viewMode === 'year') {
    return addMonths(date, viewMode === 'year' ? 12 * direction : direction);
  }
  return addDays(date, viewMode === 'day' ? direction : 7 * direction);
}

function buildQuietHoursConfig(collapsed: boolean): QuietHoursConfig {
  return {
    startMin: QUIET_START_MIN,
    endMin: QUIET_END_MIN,
    collapsed,
    seamPx: QUIET_SEAM_PX,
    pxPerHour: PX_PER_HOUR,
  };
}

/** The days a view shows: the day, the week from its first day, or the month's whole weeks. The year view draws from `projectYear`. */
function projectView(
  transport: AsyncCoreBridgeTransport,
  anchorDate: string,
  viewMode: ViewMode,
  weekStart: WeekStart,
  viewTz: string,
  quietHours: QuietHoursConfig,
): Promise<ProjectedRange> {
  if (viewMode === 'month') {
    return Promise.resolve(transport.projectMonth(anchorDate.slice(0, 7), viewTz, quietHours));
  }
  const week = viewMode === 'week' ? getWeekDates(anchorDate, weekStart) : [anchorDate];
  return Promise.resolve(
    transport.projectRange(week[0], week[week.length - 1], viewTz, quietHours),
  );
}

export async function fetchViewSnapshot(
  transport: AsyncCoreBridgeTransport,
  anchorDate: string,
  viewMode: ViewMode,
  locale: DeviceLocale,
  viewTz: string,
  quietHours: QuietHoursConfig,
): Promise<EngineViewSnapshot> {
  // The week's first day decides what to project, so the preference is read first.
  const enginePreferences = await transport.getEnginePreferences();
  const weekStart = enginePreferences.weekStart ?? locale.weekStart;
  const [
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadline,
    layers,
    holidayCalendars,
    travel,
  ] = await Promise.all([
    projectView(transport, anchorDate, viewMode, weekStart, viewTz, quietHours),
    transport.listUnscheduled(),
    transport.listItems(),
    transport.canUndo(),
    transport.canRedo(),
    transport.pendingSyncCount(),
    transport.nextSyncDeadlineMs(),
    transport.listLayers(),
    transport.listHolidayCalendars(),
    transport.getTravelState(),
  ]);

  return {
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadlineMs: nextSyncDeadline ?? null,
    layers,
    holidayCalendars,
    enginePreferences,
    travel,
    locale,
    weekStart,
  };
}

export function useTokizoraEngine(): UseTokizoraEngineResult {
  const runtime: 'wasm' | 'tauri' = useMemo(
    () => (isTauriRuntime() ? 'tauri' : 'wasm'),
    [],
  );
  const bridgeRef = useRef<CoreBridge | null>(null);
  const transportRef = useRef<AsyncCoreBridgeTransport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(
    DEFAULT_PREFERENCES,
  );
  const [anchorDate, setAnchorDate] = useState<string>(() =>
    getAnchorDateString(),
  );
  const [revision, setRevision] = useState(0);
  const [viewSnapshot, setViewSnapshot] = useState<EngineViewSnapshot>(
    EMPTY_VIEW_SNAPSHOT,
  );
  const [activeToast, setActiveToast] = useState<ActiveToast | null>(null);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [setupPending, setSetupPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const initialAnchorRef = useRef(anchorDate);
  /** Set when the engine starts and whenever the app comes forward; engines made later get it too. */
  const localeRef = useRef<DeviceLocale>(DEFAULT_LOCALE);

  useEffect(() => {
    let cancelled = false;
    let createdBridge: CoreBridge | null = null;
    let createdTransport: AsyncCoreBridgeTransport | null = null;
    let startupRecovery: StartupRecovery | null = null;
    let firstRun = false;

    async function bootstrap(): Promise<void> {
      let transport: AsyncCoreBridgeTransport;

      if (runtime === 'tauri') {
        const tauriTransport = new TauriCoreTransport();
        transport = tauriTransport;
        createdTransport = tauriTransport;

        // First launch (DESKTOP.md §5.3): a database nothing was ever saved to starts empty and is
        // marked as used, so first-run setup shows once.
        if (await desktopShell.isNewDatabase()) {
          await tauriTransport.resetCalendar([]);
          firstRun = true;
        }

        await tauriTransport.onSyncFlushed(async () => {
          if (cancelled) {
            return;
          }
          setRevision((r) => r + 1);
          const remaining = await tauriTransport.pendingSyncCount().catch(() => 0);
          if (!cancelled && remaining === 0) {
            setActiveToast(null);
          }
        });
      } else {
        firstRun = hasNoSavedCalendar();
        const instance = await CoreBridge.create();
        createdBridge = instance;
        startupRecovery = instance.getStartupRecovery();
        transport = toAsyncTransport(instance);
        createdTransport = transport;
      }

      if (cancelled) {
        if (createdBridge) {
          createdBridge.dispose();
        } else {
          await transport.dispose();
        }
        return;
      }

      const prefs = await transport.getPreferences();
      // Before the first projection, so its labels already follow the device.
      localeRef.current = await transport.syncDeviceLocale();
      const initialSnap = await fetchViewSnapshot(
        transport,
        initialAnchorRef.current,
        prefs.viewMode,
        localeRef.current,
        prefs.viewTz,
        buildQuietHoursConfig(prefs.quietHoursCollapsed),
      );

      if (cancelled) {
        if (createdBridge) {
          createdBridge.dispose();
        } else {
          await transport.dispose();
        }
        return;
      }

      bridgeRef.current = createdBridge;
      transportRef.current = transport;
      setPreferences(prefs);
      setViewSnapshot(initialSnap);
      setLoading(false);
      // Only for a calendar that did not exist a moment ago: never after saved data or a recovery.
      if (firstRun && !startupRecovery && claimFirstRun()) {
        setSetupPending(true);
      }
      if (startupRecovery) {
        setActiveToast(buildRecoveryToast(startupRecovery, Date.now()));
        return;
      }
      const damaged = await transport.ask({ method: 'listUnreadable' }, Date.now()).catch(() => []);
      if (!cancelled && damaged.length > 0) {
        setActiveToast(buildDamagedToast(damaged.length, Date.now()));
      }
    }

    bootstrap().catch((err: unknown) => {
      if (cancelled) {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to initialize Tokizora core';
      setError(message);
      setLoading(false);
    });

    return () => {
      cancelled = true;
      if (createdBridge) {
        createdBridge.dispose();
        bridgeRef.current = null;
        transportRef.current = null;
      } else if (createdTransport) {
        void createdTransport.dispose();
        transportRef.current = null;
      }
    };
  }, [runtime]);

  // Keep current-time horizon accurate every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const quietHoursConfig = useMemo<QuietHoursConfig>(
    () => buildQuietHoursConfig(preferences.quietHoursCollapsed),
    [preferences.quietHoursCollapsed],
  );

  // Refresh projection + engine state whenever revision, viewport, timezone, or quiet hours change.
  useEffect(() => {
    const transport = transportRef.current;
    if (!transport || loading) {
      return;
    }
    let cancelled = false;
    fetchViewSnapshot(
      transport,
      anchorDate,
      preferences.viewMode,
      localeRef.current,
      preferences.viewTz,
      quietHoursConfig,
    )
      .then((snap) => {
        if (!cancelled) {
          setViewSnapshot(snap);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to project calendar range',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    loading,
    revision,
    anchorDate,
    preferences.viewMode,
    preferences.viewTz,
    quietHoursConfig,
  ]);

  const {
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadlineMs,
    layers,
    holidayCalendars,
    enginePreferences,
    travel: travelState,
    locale: deviceLocale,
    weekStart,
  } = viewSnapshot;
  // Before anything renders: every time the app writes follows the clock its labels were made for.
  setClock(deviceLocale.hour12);
  const layersRef = useRef<Layer[]>(layers);
  layersRef.current = layers;

  // ---- Auto travel time (docs/TRAVEL.md section 7) ------------------------------------------
  const travelRunnerRef = useRef<TravelRunner | null>(null);
  const travelProviderRef = useRef(new MockTravelProvider());
  const [travelRunnerState, setTravelRunnerState] =
    useState<TravelRunnerState>(IDLE_TRAVEL_RUNNER);
  // The days on screen (a month's own weeks come from the engine).
  const rangeStart = projectedRange?.startDate ?? anchorDate;
  const rangeEnd = projectedRange?.endDate ?? anchorDate;
  const travelRangeRef = useRef({
    startDate: rangeStart,
    endDate: rangeEnd,
    viewTz: preferences.viewTz,
  });
  travelRangeRef.current = {
    startDate: rangeStart,
    endDate: rangeEnd,
    viewTz: preferences.viewTz,
  };
  const travelEnabled = travelState.settings.enabled;
  /** Undo/redo restores a coherent estimate: re-plan, but never overwrite it for staleness alone. */
  const travelHistoryReplanRef = useRef(false);
  /** Serializes travel writes (read-merge-write) so quick blur + toggle never lose one. */
  const travelWriteChainRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    const transport = transportRef.current;
    if (loading || !transport) {
      return;
    }
    const runner = new TravelRunner({
      transport,
      provider: travelProviderRef.current,
      getRange: () => travelRangeRef.current,
      isVisible: () =>
        typeof document === 'undefined' || document.visibilityState !== 'hidden',
      onState: setTravelRunnerState,
      onApplied: (res, info) => {
        setRevision((r) => r + 1);
        if (info.recordHistory) {
          pushToastFromMutationRef.current?.(res.mutation);
        }
      },
    });
    travelRunnerRef.current = runner;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runner.notifyVisible();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    runner.start();
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      runner.stop();
      travelRunnerRef.current = null;
    };
  }, [loading]);

  // View change: abort in-flight lookups for the old viewport and plan the new one.
  useEffect(() => {
    if (loading || !travelEnabled) {
      return;
    }
    void travelRunnerRef.current?.requestRun('view');
  }, [
    loading,
    travelEnabled,
    rangeStart,
    rangeEnd,
    preferences.viewTz,
  ]);

  // Edits (moved events, new locations, undo/redo) may change fingerprints: re-plan, debounced.
  useEffect(() => {
    const fromHistory = travelHistoryReplanRef.current;
    travelHistoryReplanRef.current = false;
    if (loading || !travelEnabled) {
      return;
    }
    const timer = setTimeout(() => {
      void travelRunnerRef.current?.requestRun(fromHistory ? 'history' : 'revision');
    }, 200);
    return () => clearTimeout(timer);
  }, [loading, travelEnabled, revision]);

  // On web, flush due sync operations right after the 5-second grace deadline expires.
  // On Tauri desktop, the Rust DebounceHandle owns the timer and emits `tokizora://sync-flushed`.
  useEffect(() => {
    const transport = transportRef.current;
    if (
      runtime === 'tauri' ||
      !transport ||
      loading ||
      pendingSyncCount === 0 ||
      nextSyncDeadlineMs === null
    ) {
      return;
    }
    const delayMs = Math.max(25, nextSyncDeadlineMs - Date.now() + 30);
    const timer = setTimeout(() => {
      const current = transportRef.current;
      if (!current) {
        return;
      }
      void (async () => {
        const flushed = await current.flushDueSync(Date.now());
        const remaining = await current.pendingSyncCount();
        if (flushed.length > 0 || remaining === 0) {
          setRevision((r) => r + 1);
          setActiveToast((prev) => (prev && remaining === 0 ? null : prev));
        }
      })();
    }, delayMs);

    return () => clearTimeout(timer);
  }, [runtime, loading, pendingSyncCount, nextSyncDeadlineMs, revision]);

  // Auto-dismiss every toast; the sync flush timer above only covers pending-sync toasts.
  useEffect(() => {
    if (!activeToast) {
      return;
    }
    const delay = Math.max(0, computeToastExpiryMs(activeToast) - Date.now());
    const timer = setTimeout(() => {
      setActiveToast((prev) => (prev && prev.id === activeToast.id ? null : prev));
    }, delay);
    return () => clearTimeout(timer);
  }, [activeToast]);

  const nowInfo = useMemo(
    () => getNowInTimeZone(preferences.viewTz, new Date(nowTick)),
    [preferences.viewTz, nowTick],
  );

  const noteContextRef = useRef({ viewTz: preferences.viewTz, weekStart });
  noteContextRef.current = { viewTz: preferences.viewTz, weekStart };

  const pushToastFromMutation = useCallback((res: EngineMutationResult, note?: string, detail?: string) => {
    const show = (undoLabel: string): void => {
      setImportReport(null);
      setActiveToast({
        id: createItemId('toast'),
        undoLabel,
        detail,
        affectedCount: res.affectedIds.length,
        deadlineMs: res.pendingSyncDeadlineMs,
        createdAtMs: Date.now(),
      });
    };
    const own = note ?? friendlyUndoLabel(res.undoLabel, layersRef.current);
    const followOn = note === undefined ? followOnOf(res.affectedIds) : null;
    const transport = transportRef.current;
    if (!followOn || !transport) {
      show(own);
      return;
    }
    // Ticking off something that comes back some days later: the note says when.
    void Promise.all([transport.getItem(followOn.prevId), transport.getItem(followOn.id)]).then(
      ([done, next]) => {
        const { viewTz, weekStart: first } = noteContextRef.current;
        show(done && next ? doneNote(done, next, viewTz, first) : own);
      },
      () => show(own),
    );
  }, []);

  const pushToastFromMutationRef = useRef<
    ((res: EngineMutationResult) => void) | null
  >(null);
  pushToastFromMutationRef.current = pushToastFromMutation;

  const showError = useCallback((err: unknown) => {
    const failure = describeEngineError(err);
    setActiveToast({
      id: createItemId('toast'),
      undoLabel: failure.title,
      detail: failure.detail,
      tone: 'error',
      affectedCount: 0,
      deadlineMs: null,
      createdAtMs: Date.now(),
    });
  }, []);

  /** Runs an engine mutation; rejections (read-only layer, invalid input) become a toast. */
  const guarded = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (err) {
        showError(err);
        return null;
      }
    },
    [showError],
  );

  const refresh = useCallback(() => setRevision((r) => r + 1), []);

  // The device's clock or first day can change while the app is open (System Settings, a new
  // region): ask again when the window comes forward, and redraw only if it did change.
  useEffect(() => {
    if (loading || typeof document === 'undefined') {
      return undefined;
    }
    const check = (): void => {
      const transport = transportRef.current;
      if (!transport || document.visibilityState === 'hidden') {
        return;
      }
      void transport
        .syncDeviceLocale()
        .then((next) => {
          if (!sameLocale(next, localeRef.current)) {
            localeRef.current = next;
            setRevision((r) => r + 1);
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [loading]);

  const goPrev = useCallback(() => {
    setAnchorDate((prev) => stepPeriod(prev, preferences.viewMode, -1));
  }, [preferences.viewMode]);

  const goNext = useCallback(() => {
    setAnchorDate((prev) => stepPeriod(prev, preferences.viewMode, 1));
  }, [preferences.viewMode]);

  const goToday = useCallback(() => {
    setAnchorDate(getNowInTimeZone(preferences.viewTz).dateStr);
  }, [preferences.viewTz]);

  const selectDate = useCallback((dateStr: string) => {
    setAnchorDate(dateStr);
  }, []);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    const transport = transportRef.current;
    if (!transport) {
      setPreferences((prev) => ({ ...prev, ...patch }));
      return;
    }
    void transport
      .updatePreferences(patch)
      .then((next) => {
        setPreferences(next);
      })
      .catch((err: unknown) => showError(err));
  }, [showError]);

  const setSwitch = useCallback(
    (name: ViewSwitch, on: boolean) => updatePrefs({ switches: { [name]: on } }),
    [updatePrefs],
  );

  const setViewMode = useCallback(
    (viewMode: ViewMode) => updatePrefs({ viewMode }),
    [updatePrefs],
  );

  const setViewTz = useCallback(
    (viewTz: string) => {
      const oldToday = getNowInTimeZone(preferences.viewTz).dateStr;
      updatePrefs({ viewTz });
      if (anchorDate === oldToday) {
        setAnchorDate(getNowInTimeZone(viewTz).dateStr);
      }
    },
    [anchorDate, preferences.viewTz, updatePrefs],
  );

  const setSecondaryTimeZones = useCallback(
    (secondaryTimeZones: string[]) => updatePrefs({ secondaryTimeZones }),
    [updatePrefs],
  );

  const toggleSecondaryTimeZone = useCallback(
    (tz: string) => {
      if (tz === preferences.viewTz) {
        return;
      }
      const existing = preferences.secondaryTimeZones;
      if (existing.includes(tz)) {
        updatePrefs({
          secondaryTimeZones: existing.filter((item) => item !== tz),
        });
      } else {
        const next = [...existing, tz].slice(-MAX_SECONDARY_TIMEZONES);
        updatePrefs({ secondaryTimeZones: next });
      }
    },
    [preferences.viewTz, preferences.secondaryTimeZones, updatePrefs],
  );

  const swapPrimaryWithSecondary = useCallback(
    (targetTz: string) => {
      if (targetTz === preferences.viewTz) {
        return;
      }
      const oldPrimary = preferences.viewTz;
      const oldToday = getNowInTimeZone(oldPrimary).dateStr;
      const idx = preferences.secondaryTimeZones.indexOf(targetTz);
      const nextSecondaries = [...preferences.secondaryTimeZones];
      if (idx >= 0) {
        nextSecondaries[idx] = oldPrimary;
      } else {
        nextSecondaries.unshift(oldPrimary);
      }
      updatePrefs({
        viewTz: targetTz,
        secondaryTimeZones: nextSecondaries.slice(0, MAX_SECONDARY_TIMEZONES),
      });
      if (anchorDate === oldToday) {
        setAnchorDate(getNowInTimeZone(targetTz).dateStr);
      }
    },
    [anchorDate, preferences.viewTz, preferences.secondaryTimeZones, updatePrefs],
  );

  const setThemeMode = useCallback(
    (theme: ThemeChoice) => updatePrefs({ theme }),
    [updatePrefs],
  );

  const finishSetup = useCallback(
    async (patch: Partial<EnginePreferences>): Promise<void> => {
      setSetupPending(false);
      const transport = transportRef.current;
      if (!transport) {
        return;
      }
      await guarded(async () => {
        const current = await transport.getEnginePreferences();
        if (isNoopPreferencePatch(current, patch)) {
          return;
        }
        // One command for every choice, then the engine is rebuilt from its own snapshot: the
        // choices are where the calendar starts, so Undo has nothing to offer, and no toast says
        // "changed" about things the person has just picked.
        await transport.applyCommand(setPreferencesCommand(current, patch), Date.now());
        await transport.reloadFromSnapshot();
        setRevision((r) => r + 1);
      });
    },
    [guarded],
  );

  const toggleQuietHours = useCallback(() => {
    updatePrefs({ quietHoursCollapsed: !preferences.quietHoursCollapsed });
  }, [preferences.quietHoursCollapsed, updatePrefs]);

  const toggleTbdDrawer = useCallback(() => {
    updatePrefs({ tbdDrawerOpen: !preferences.tbdDrawerOpen });
  }, [preferences.tbdDrawerOpen, updatePrefs]);

  const createItem = useCallback(
    async (item: CalendarItem): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await transport.applyCommand(
          {
            kind: 'createItem',
            item: stampOriginTz(item, preferences.viewTz),
          },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const updateItem = useCallback(
    async (item: CalendarItem): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await applyUpdateItemOpAsync(transport, item, Date.now(), preferences.viewTz);
        if (res) {
          setRevision((r) => r + 1);
          pushToastFromMutation(res);
        }
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const deleteItem = useCallback(
    async (
      itemId: string,
      occurrenceFallback?: CalendarItem,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await applyDeleteItemOpAsync(
          transport,
          itemId,
          occurrenceFallback,
          Date.now(),
          preferences.viewTz,
        );
        if (res) {
          setRevision((r) => r + 1);
          pushToastFromMutation(res, undefined, TRASH_DETAIL);
        }
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  /** Changes one occurrence (`base` as shown, `item` as edited), it and the following ones, or all. */
  const editSeries = useCallback(
    async (
      base: CalendarItem,
      item: CalendarItem,
      scope: SeriesScope,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await transport.applyCommand(
          {
            kind: 'editSeries',
            base,
            item,
            scope,
            newId: createItemId('item'),
            viewTz: preferences.viewTz,
          },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const deleteFollowing = useCallback(
    async (occurrence: CalendarItem): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      const { recurrenceMasterId, originalStartUtc } = occurrence;
      if (!transport || !recurrenceMasterId || !originalStartUtc) {
        return null;
      }
      return guarded(async () => {
        const res = await transport.applyCommand(
          {
            kind: 'deleteFollowing',
            itemId: recurrenceMasterId,
            originalStart: originalStartUtc,
            viewTz: preferences.viewTz,
          },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res, undefined, TRASH_DETAIL);
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  /** The item as it would be after a drag; nothing is stored yet. */
  const adjustItem = useCallback(
    async (item: CalendarItem, by: TimeAdjustment): Promise<CalendarItem | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => ({
        ...item,
        timeMode: await transport.adjustTime(item.timeMode, preferences.viewTz, by),
      }));
    },
    [guarded, preferences.viewTz],
  );

  const findTime = useCallback(
    async (options: FindTimeOptions): Promise<OpenTime[]> =>
      (await guarded(
        async () =>
          (await transportRef.current?.findTime(options, preferences.viewTz, Date.now())) ?? [],
      )) ?? [],
    [guarded, preferences.viewTz],
  );

  const tripPlan = useCallback(
    async (id: string): Promise<TripPlan | null> => {
      try {
        return (await transportRef.current?.tripPlan(id, preferences.viewTz, Date.now())) ?? null;
      } catch {
        return null;
      }
    },
    [preferences.viewTz],
  );

  const duplicateItem = useCallback(
    async (item: CalendarItem): Promise<CalendarItem | null> =>
      (await guarded(
        async () => (await transportRef.current?.duplicateItem(item, createItemId('item'))) ?? null,
      )) ?? null,
    [guarded],
  );

  const exportIcs = useCallback(
    async (options: ExportIcsOptions = {}): Promise<void> => {
      try {
        const file = await transportRef.current?.exportIcs(options, preferences.viewTz, Date.now());
        if (!file) {
          return;
        }
        const name = isTauriRuntime() ? await desktopShell.saveIcs(file) : downloadIcs(file);
        setActiveToast({
          id: createItemId('toast'),
          undoLabel: `Saved ${file.count} ${file.count === 1 ? 'item' : 'items'}`,
          detail: `${name} is in your downloads.`,
          tone: 'info',
          affectedCount: 0,
          deadlineMs: null,
          createdAtMs: Date.now(),
        });
      } catch (err) {
        showError(err);
      }
    },
    [preferences.viewTz, showError],
  );

  const scheduleItemOnGrid = useCallback(
    async (
      itemId: string,
      dateStr: string,
      startMin: number,
      durationMin: number = 60,
      modeKind: 'fixedUtc' | 'floatingLocal' = 'fixedUtc',
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      const timeMode = buildTimeModeForSlot(
        dateStr,
        startMin,
        durationMin,
        modeKind,
        preferences.viewTz,
      );
      return guarded(async () => {
        const res = await transport.applyCommand(
          { kind: 'scheduleItem', itemId, timeMode },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const nudgeItem = useCallback(
    async (
      itemId: string,
      deltaMin: number,
      occurrenceFallback?: CalendarItem,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await applyNudgeItemOpAsync(
          transport,
          itemId,
          deltaMin,
          occurrenceFallback,
          Date.now(),
          preferences.viewTz,
        );
        if (res) {
          setRevision((r) => r + 1);
          pushToastFromMutation(res);
        }
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const toggleComplete = useCallback(
    async (
      itemId: string,
      occurrenceFallback?: CalendarItem,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await applyToggleCompleteOpAsync(
          transport,
          itemId,
          occurrenceFallback,
          Date.now(),
          preferences.viewTz,
        );
        if (res) {
          setRevision((r) => r + 1);
          pushToastFromMutation(res);
        }
        return res;
      });
    },
    [guarded, preferences.viewTz, pushToastFromMutation],
  );

  const bulkShiftToday = useCallback(
    async (deltaMin: number): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
      const currentNow = getNowInTimeZone(preferences.viewTz);
      const targetDate = anchorDate;
      let afterMinute = 0;

      if (targetDate === currentNow.dateStr) {
        const dayProj = await transport.projectDay(
          targetDate,
          preferences.viewTz,
          quietHoursConfig,
        );
        const hasUpcomingAfterNow = dayProj.timedItems.some(
          (t) =>
            !t.item.isCompleted &&
            !t.item.isCancelled &&
            (t.item.kind === 'event' || t.item.kind === 'task') &&
            t.startMin >= currentNow.minuteOfDay,
        );
        afterMinute = hasUpcomingAfterNow ? currentNow.minuteOfDay : 0;
      }

      const res = await transport.bulkShiftRemaining(
        targetDate,
        afterMinute,
        deltaMin,
        preferences.viewTz,
        Date.now(),
      );
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
      return res;
      });
    },
    [
      anchorDate,
      guarded,
      preferences.viewTz,
      quietHoursConfig,
      pushToastFromMutation,
    ],
  );

  const undo = useCallback(async (): Promise<EngineMutationResult | null> => {
    const transport = transportRef.current;
    if (!transport) {
      return null;
    }
    return guarded(async () => {
      const res = await transport.undo(Date.now());
      if (res) {
        travelHistoryReplanRef.current = true;
        setRevision((r) => r + 1);
        setImportReport(null);
        setActiveToast({
          id: createItemId('toast'),
          undoLabel: `Undid: ${friendlyUndoLabel(res.undoLabel, layersRef.current)}`,
          affectedCount: res.affectedIds.length,
          deadlineMs: res.pendingSyncDeadlineMs,
          createdAtMs: Date.now(),
        });
      }
      return res;
    });
  }, [guarded]);

  const redo = useCallback(async (): Promise<EngineMutationResult | null> => {
    const transport = transportRef.current;
    if (!transport) {
      return null;
    }
    return guarded(async () => {
      const res = await transport.redo(Date.now());
      if (res) {
        travelHistoryReplanRef.current = true;
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
      }
      return res;
    });
  }, [guarded, pushToastFromMutation]);

  const parseQuickAdd = useCallback(
    (
      input: string,
      entryTz?: string,
    ): ParsedQuickAdd | null | Promise<ParsedQuickAdd | null> => {
      const targetTz = entryTz ?? preferences.viewTz;
      const nowLocal = getNowInTimeZone(targetTz).localDateTimeStr;
      if (bridgeRef.current) {
        return bridgeRef.current.parseQuickAdd(input, nowLocal, targetTz);
      }
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return transport.parseQuickAdd(input, nowLocal, targetTz);
    },
    [preferences.viewTz],
  );

  const dismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  const dismissImportReport = useCallback(() => {
    setImportReport(null);
  }, []);

  // Imports run one at a time: two quick drops must not interleave, and `importing` must stay
  // true until the last one finishes.
  const importChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const importsInFlightRef = useRef(0);

  const importIcsFile = useCallback(
    (file: IcsFileLike): Promise<ImportReport | null> => {
      const run = async (): Promise<ImportReport | null> => {
        const transport = transportRef.current;
        if (!transport) {
          return null;
        }
        try {
          const outcome = await runIcsImport(transport, file, {}, Date.now());
          if (!outcome.ok) {
            setActiveToast({
              id: createItemId('toast'),
              undoLabel: outcome.failure.title,
              detail: outcome.failure.detail,
              tone: 'error',
              affectedCount: 0,
              deadlineMs: null,
              createdAtMs: Date.now(),
            });
            return null;
          }
          setRevision((r) => r + 1);
          pushToastFromMutation(outcome.summary.mutation);
          // After the toast: any new mutation clears the report so its Undo can never revert
          // something other than this import.
          setImportReport(outcome.report);
          return outcome.report;
        } catch (err) {
          showError(err);
          return null;
        }
      };
      importsInFlightRef.current += 1;
      setImporting(true);
      const next = importChainRef.current.then(run, run).finally(() => {
        importsInFlightRef.current -= 1;
        if (importsInFlightRef.current === 0) {
          setImporting(false);
        }
      });
      importChainRef.current = next;
      return next;
    },
    [pushToastFromMutation, showError],
  );

  const showBackupError = useCallback((err: unknown, title: string) => {
    const failure = describeEngineError(err);
    setActiveToast({
      id: createItemId('toast'),
      undoLabel: failure.kind === 'invalidBackup' ? failure.title : title,
      detail: failure.detail,
      tone: 'error',
      affectedCount: 0,
      deadlineMs: null,
      createdAtMs: Date.now(),
    });
  }, []);

  const showInfo = useCallback((undoLabel: string, detail?: string) => {
    setActiveToast({
      id: createItemId('toast'),
      undoLabel,
      detail,
      tone: 'info',
      affectedCount: 0,
      deadlineMs: null,
      createdAtMs: Date.now(),
    });
  }, []);

  const backup = useMemo<BackupController>(
    () => ({
      backUpNow: async () => {
        const transport = transportRef.current;
        if (!transport) {
          return false;
        }
        try {
          if (isTauriRuntime()) {
            const status = await desktopShell.backupNow();
            showInfo(
              'Backup saved',
              status.folder && !status.lastError
                ? 'A copy is kept on this Mac and in your backup folder.'
                : 'A copy is kept on this Mac.',
            );
          } else {
            const file = await transport.exportBackup(preferences.viewTz, Date.now());
            showInfo('Backup saved', `${downloadFile(file, 'application/json')} is in your downloads.`);
          }
          return true;
        } catch (err) {
          showBackupError(err, "Couldn't back up");
          return false;
        }
      },
      inspect: async (read) => {
        const transport = transportRef.current;
        if (!transport) {
          return null;
        }
        try {
          const text = await read();
          return { text, summary: await transport.inspectBackup(text, preferences.viewTz) };
        } catch (err) {
          showBackupError(err, "Couldn't open that backup");
          return null;
        }
      },
      restore: async (text) => {
        const transport = transportRef.current;
        if (!transport) {
          return false;
        }
        try {
          const { summary } = await transport.restoreBackup(text, preferences.viewTz, Date.now());
          travelHistoryReplanRef.current = true;
          setImportReport(null);
          setRevision((r) => r + 1);
          showInfo('Calendar restored', describeBackup(summary, preferences.viewTz));
          return true;
        } catch (err) {
          showBackupError(err, 'Nothing was restored');
          return false;
        }
      },
      replaced: async () => {
        try {
          return (await transportRef.current?.replacedBackup()) ?? null;
        } catch {
          return null;
        }
      },
      report: showBackupError,
    }),
    [preferences.viewTz, showBackupError, showInfo],
  );

  const setEnginePreferences = useCallback(
    async (
      patch: Partial<EnginePreferences>,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const current = await transport.getEnginePreferences();
        if (isNoopPreferencePatch(current, patch)) {
          // A double-tap must not stack an empty undo step.
          return null;
        }
        const res = await transport.applyCommand(
          setPreferencesCommand(current, patch),
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      });
    },
    [guarded, pushToastFromMutation],
  );

  const applyLayerCommand = useCallback(
    async (command: Command): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await transport.applyCommand(command, Date.now());
        setRevision((r) => r + 1);
        pushToastFromMutation(res, undefined, command.kind === 'deleteLayer' ? TRASH_DETAIL : undefined);
        return res;
      });
    },
    [guarded, pushToastFromMutation],
  );

  const showChange = useCallback(
    (res: EngineMutationResult, note?: string, detail?: string): void => {
      setRevision((r) => r + 1);
      pushToastFromMutation(res, note, detail);
    },
    [pushToastFromMutation],
  );

  const run = useCallback(
    async (command: Command, note?: string): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const res = await transport.applyCommand(command, Date.now());
        showChange(res, note);
        return res;
      });
    },
    [guarded, showChange],
  );

  const ask = useCallback(
    async <M extends AskMethod>(request: AskRequest<M>): Promise<EngineAnswers[M] | null> => {
      const transport = transportRef.current;
      return transport ? guarded(() => transport.ask(request, Date.now())) : null;
    },
    [guarded],
  );

  const askQuietly = useCallback(async <M extends AskMethod>(request: AskRequest<M>): Promise<EngineAnswers[M]> => {
    const transport = transportRef.current;
    if (!transport) {
      throw new Error('The calendar is not open.');
    }
    return transport.ask(request, Date.now());
  }, []);

  const clearCalendar = useCallback(async (): Promise<void> => {
    await transportRef.current?.resetCalendar([]);
    setRevision((r) => r + 1);
  }, []);

  const askLight = useCallback(
    (date: string) => ask({ method: 'skyLight', date, viewTz: preferences.viewTz }),
    [ask, preferences.viewTz],
  );
  const drawnTheme = useDrawnTheme(preferences.theme, preferences.viewTz, enginePreferences.skyCity ?? null, !loading, askLight);

  const toggleTheme = useCallback(() => {
    updatePrefs({ theme: drawnTheme === 'yozora' ? 'asazora' : 'yozora' });
  }, [drawnTheme, updatePrefs]);

  const patchLayerSubscription = useCallback(
    async (
      layerId: string,
      patch: Partial<LayerSubscription>,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      return guarded(async () => {
        const current = (await transport.listLayers()).find((l) => l.id === layerId);
        if (!current) {
          throw { kind: 'layerNotFound', message: `layer ${layerId} not found` };
        }
        const res = await transport.applyCommand(
          {
            kind: 'setLayerSubscription',
            layerId,
            subscription: patchSubscription(current.subscription, patch),
          },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      });
    },
    [guarded, pushToastFromMutation],
  );

  const setTravelSettings = useCallback(
    async (
      patch: Partial<TravelSettings>,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      // Enabling / changing mode or address is ONE undoable step (the settings command); the
      // lookups that follow are background (recordHistory:false) via the re-plan effects.
      const run = () =>
        guarded(async () => {
          const current = (await transport.getTravelState()).settings;
          const next: TravelSettings = { ...current, ...patch };
          if (JSON.stringify(next) === JSON.stringify(current)) {
            return null;
          }
          const res = await transport.applyCommand(
            { kind: 'setTravelSettings', settings: next },
            Date.now(),
          );
          setRevision((r) => r + 1);
          pushToastFromMutation(res);
          return res;
        });
      const result = travelWriteChainRef.current.then(run, run);
      travelWriteChainRef.current = result.catch(() => undefined);
      return result;
    },
    [guarded, pushToastFromMutation],
  );

  const setTravelPlan = useCallback(
    async (
      planKey: string,
      plan: TravelPlan | null,
    ): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      const run = () =>
        guarded(async () => {
          const res = await transport.applyCommand(
            { kind: 'setTravelPlan', itemId: planKey, plan },
            Date.now(),
          );
          setRevision((r) => r + 1);
          pushToastFromMutation(res);
          return res;
        });
      const result = travelWriteChainRef.current.then(run, run);
      travelWriteChainRef.current = result.catch(() => undefined);
      return result;
    },
    [guarded, pushToastFromMutation],
  );

  const refreshTravel = useCallback(async (planKey: string): Promise<void> => {
    // Wait for any queued travel write so Refresh sees the latest plan, then force this plan.
    await travelWriteChainRef.current;
    await travelRunnerRef.current?.refreshNow({ forceItemId: planKey });
  }, []);

  const travel = useMemo<TravelController>(
    () => ({
      settings: travelState.settings,
      plans: travelState.plans,
      runner: travelRunnerState,
      providerId: travelProviderRef.current.id,
      setSettings: setTravelSettings,
      setPlan: setTravelPlan,
      refresh: refreshTravel,
    }),
    [
      travelState,
      travelRunnerState,
      setTravelSettings,
      setTravelPlan,
      refreshTravel,
    ],
  );

  return {
    travel,
    backup,
    bridge: bridgeRef.current,
    runtime,
    loading,
    error,
    preferences,
    anchorDate,
    todayDateStr: nowInfo.dateStr,
    nowMinuteOfDay: nowInfo.minuteOfDay,
    revision,
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadlineMs,
    activeToast,
    layers,
    holidayCalendars,
    enginePreferences,
    deviceLocale,
    weekStart,
    importReport,
    importing,
    importIcsFile,
    dismissImportReport,
    setEnginePreferences,
    setSwitch,
    applyLayerCommand,
    patchLayerSubscription,
    ask,
    askQuietly,
    clearCalendar,
    run,
    showChange,
    showInfo,
    showError,
    refresh,
    goPrev,
    goNext,
    goToday,
    selectDate,
    setViewMode,
    setViewTz,
    setSecondaryTimeZones,
    toggleSecondaryTimeZone,
    swapPrimaryWithSecondary,
    drawnTheme,
    toggleTheme,
    setThemeMode,
    setupPending,
    finishSetup,
    toggleQuietHours,
    toggleTbdDrawer,
    createItem,
    updateItem,
    deleteItem,
    editSeries,
    deleteFollowing,
    adjustItem,
    findTime,
    tripPlan,
    duplicateItem,
    exportIcs,
    scheduleItemOnGrid,
    nudgeItem,
    toggleComplete,
    bulkShiftToday,
    undo,
    redo,
    parseQuickAdd,
    dismissToast,
  };
}
