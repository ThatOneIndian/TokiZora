import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CoreBridge,
  DEFAULT_PREFERENCES,
  MAX_SECONDARY_TIMEZONES,
  TauriCoreTransport,
  isTauriRuntime,
  toAsyncTransport,
  type AsyncCoreBridgeTransport,
  type CalendarItem,
  type EngineMutationResult,
  type ParsedQuickAdd,
  type ProjectedRange,
  type QuietHoursConfig,
  type ThemeMode,
  type UserPreferences,
  type ViewMode,
} from '../bridge';
import { computeToastExpiryMs } from '../utils/toast';
import { createDemoSeed, getAnchorDateString } from '../data/seed';
import {
  addDays,
  buildTimeModeForSlot,
  createItemId,
  getNowInTimeZone,
  getRolling4WeekDates,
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
}

export interface UseTokizoraEngineResult {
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
  goPrev: () => void;
  goNext: () => void;
  goToday: () => void;
  selectDate: (dateStr: string) => void;
  setViewMode: (mode: ViewMode) => void;
  setViewTz: (tz: string) => void;
  setSecondaryTimeZones: (tzs: string[]) => void;
  toggleSecondaryTimeZone: (tz: string) => void;
  swapPrimaryWithSecondary: (tz: string) => void;
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleQuietHours: () => void;
  toggleTbdDrawer: () => void;
  createItem: (item: CalendarItem) => Promise<EngineMutationResult | null>;
  updateItem: (item: CalendarItem) => Promise<EngineMutationResult | null>;
  deleteItem: (
    itemId: string,
    occurrenceFallback?: CalendarItem,
  ) => Promise<EngineMutationResult | null>;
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
  resetDemoData: () => void;
  dismissToast: () => void;
}

interface EngineViewSnapshot {
  projectedRange: ProjectedRange | null;
  unscheduledItems: CalendarItem[];
  allItems: CalendarItem[];
  canUndo: boolean;
  canRedo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
}

const EMPTY_VIEW_SNAPSHOT: EngineViewSnapshot = {
  projectedRange: null,
  unscheduledItems: [],
  allItems: [],
  canUndo: false,
  canRedo: false,
  pendingSyncCount: 0,
  nextSyncDeadlineMs: null,
};

function computeRangeBounds(anchorDate: string, viewMode: ViewMode) {
  if (viewMode === 'day') {
    return { startDate: anchorDate, endDate: anchorDate };
  }
  if (viewMode === 'week') {
    const week = getWeekDates(anchorDate);
    return { startDate: week[0], endDate: week[6] };
  }
  const rolling = getRolling4WeekDates(anchorDate);
  return { startDate: rolling[0], endDate: rolling[rolling.length - 1] };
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

async function fetchViewSnapshot(
  transport: AsyncCoreBridgeTransport,
  startDate: string,
  endDate: string,
  viewTz: string,
  quietHours: QuietHoursConfig,
): Promise<EngineViewSnapshot> {
  const [
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadline,
  ] = await Promise.all([
    transport.projectRange(startDate, endDate, viewTz, quietHours),
    transport.listUnscheduled(),
    transport.listItems(),
    transport.canUndo(),
    transport.canRedo(),
    transport.pendingSyncCount(),
    transport.nextSyncDeadlineMs(),
  ]);

  return {
    projectedRange,
    unscheduledItems,
    allItems,
    canUndo,
    canRedo,
    pendingSyncCount,
    nextSyncDeadlineMs: nextSyncDeadline ?? null,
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
  const [nowTick, setNowTick] = useState(() => Date.now());
  const initialAnchorRef = useRef(anchorDate);

  useEffect(() => {
    let cancelled = false;
    let createdBridge: CoreBridge | null = null;
    let createdTransport: AsyncCoreBridgeTransport | null = null;

    async function bootstrap(): Promise<void> {
      let transport: AsyncCoreBridgeTransport;

      if (runtime === 'tauri') {
        const tauriTransport = new TauriCoreTransport();
        transport = tauriTransport;
        createdTransport = tauriTransport;

        // First-launch desktop seed (DESKTOP.md §5.3): if SQLite is empty, seed demo data.
        const existingItems = await tauriTransport.listItems();
        if (existingItems.length === 0) {
          await tauriTransport.resetDemoData(createDemoSeed());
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
        const instance = await CoreBridge.create();
        createdBridge = instance;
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
      const bounds = computeRangeBounds(
        initialAnchorRef.current,
        prefs.viewMode,
      );
      const initialSnap = await fetchViewSnapshot(
        transport,
        bounds.startDate,
        bounds.endDate,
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

  const visibleRangeBounds = useMemo(
    () => computeRangeBounds(anchorDate, preferences.viewMode),
    [anchorDate, preferences.viewMode],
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
      visibleRangeBounds.startDate,
      visibleRangeBounds.endDate,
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
    visibleRangeBounds.startDate,
    visibleRangeBounds.endDate,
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
  } = viewSnapshot;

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

  const pushToastFromMutation = useCallback((res: EngineMutationResult) => {
    const now = Date.now();
    setActiveToast({
      id: createItemId('toast'),
      undoLabel: res.undoLabel,
      affectedCount: res.affectedIds.length,
      deadlineMs: res.pendingSyncDeadlineMs,
      createdAtMs: now,
    });
  }, []);

  const goPrev = useCallback(() => {
    const step = preferences.viewMode === 'day' ? -1 : -7;
    setAnchorDate((prev) => addDays(prev, step));
  }, [preferences.viewMode]);

  const goNext = useCallback(() => {
    const step = preferences.viewMode === 'day' ? 1 : 7;
    setAnchorDate((prev) => addDays(prev, step));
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
    void transport.updatePreferences(patch).then((next) => {
      setPreferences(next);
    });
  }, []);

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
    (theme: ThemeMode) => updatePrefs({ theme }),
    [updatePrefs],
  );

  const toggleTheme = useCallback(() => {
    updatePrefs({
      theme: preferences.theme === 'yozora' ? 'asazora' : 'yozora',
    });
  }, [preferences.theme, updatePrefs]);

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
      const res = await transport.applyCommand(
        { kind: 'createItem', item },
        Date.now(),
      );
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
      return res;
    },
    [pushToastFromMutation],
  );

  const updateItem = useCallback(
    async (item: CalendarItem): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
      const res = await applyUpdateItemOpAsync(transport, item, Date.now());
      if (res) {
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
      }
      return res;
    },
    [pushToastFromMutation],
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
      const res = await applyDeleteItemOpAsync(
        transport,
        itemId,
        occurrenceFallback,
        Date.now(),
      );
      if (res) {
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
      }
      return res;
    },
    [pushToastFromMutation],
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
      const res = await transport.applyCommand(
        { kind: 'scheduleItem', itemId, timeMode },
        Date.now(),
      );
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
      return res;
    },
    [preferences.viewTz, pushToastFromMutation],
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
      const res = await applyNudgeItemOpAsync(
        transport,
        itemId,
        deltaMin,
        occurrenceFallback,
        Date.now(),
      );
      if (res) {
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
      }
      return res;
    },
    [pushToastFromMutation],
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
      const res = await applyToggleCompleteOpAsync(
        transport,
        itemId,
        occurrenceFallback,
        Date.now(),
      );
      if (res) {
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
      }
      return res;
    },
    [pushToastFromMutation],
  );

  const bulkShiftToday = useCallback(
    async (deltaMin: number): Promise<EngineMutationResult | null> => {
      const transport = transportRef.current;
      if (!transport) {
        return null;
      }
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
    },
    [anchorDate, preferences.viewTz, quietHoursConfig, pushToastFromMutation],
  );

  const undo = useCallback(async (): Promise<EngineMutationResult | null> => {
    const transport = transportRef.current;
    if (!transport) {
      return null;
    }
    const res = await transport.undo(Date.now());
    if (res) {
      setRevision((r) => r + 1);
      setActiveToast({
        id: createItemId('toast'),
        undoLabel: `Undid: ${res.undoLabel}`,
        affectedCount: res.affectedIds.length,
        deadlineMs: res.pendingSyncDeadlineMs,
        createdAtMs: Date.now(),
      });
    }
    return res;
  }, []);

  const redo = useCallback(async (): Promise<EngineMutationResult | null> => {
    const transport = transportRef.current;
    if (!transport) {
      return null;
    }
    const res = await transport.redo(Date.now());
    if (res) {
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
    }
    return res;
  }, [pushToastFromMutation]);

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

  const resetDemoData = useCallback(() => {
    const transport = transportRef.current;
    if (!transport) {
      return;
    }
    void transport.resetDemoData().then(() => {
      setAnchorDate(getAnchorDateString());
      setActiveToast(null);
      setRevision((r) => r + 1);
    });
  }, []);

  const dismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  return {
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
    goPrev,
    goNext,
    goToday,
    selectDate,
    setViewMode,
    setViewTz,
    setSecondaryTimeZones,
    toggleSecondaryTimeZone,
    swapPrimaryWithSecondary,
    toggleTheme,
    setThemeMode,
    toggleQuietHours,
    toggleTbdDrawer,
    createItem,
    updateItem,
    deleteItem,
    scheduleItemOnGrid,
    nudgeItem,
    toggleComplete,
    bulkShiftToday,
    undo,
    redo,
    parseQuickAdd,
    resetDemoData,
    dismissToast,
  };
}
