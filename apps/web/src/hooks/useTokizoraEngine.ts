import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CoreBridge,
  DEFAULT_PREFERENCES,
  type CalendarItem,
  type EngineMutationResult,
  type ParsedQuickAdd,
  type ProjectedRange,
  type QuietHoursConfig,
  type ThemeMode,
  type UserPreferences,
  type ViewMode,
} from '../bridge';
import { getAnchorDateString } from '../data/seed';
import {
  addDays,
  buildTimeModeForSlot,
  createItemId,
  getNowInTimeZone,
  getRolling4WeekDates,
  getWeekDates,
  shiftTimeModeByMinutes,
} from '../utils/dates';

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
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleQuietHours: () => void;
  toggleTbdDrawer: () => void;
  createItem: (item: CalendarItem) => EngineMutationResult | null;
  updateItem: (item: CalendarItem) => EngineMutationResult | null;
  deleteItem: (
    itemId: string,
    occurrenceFallback?: CalendarItem,
  ) => EngineMutationResult | null;
  scheduleItemOnGrid: (
    itemId: string,
    dateStr: string,
    startMin: number,
    durationMin?: number,
    modeKind?: 'fixedUtc' | 'floatingLocal',
  ) => EngineMutationResult | null;
  nudgeItem: (
    itemId: string,
    deltaMin: number,
    occurrenceFallback?: CalendarItem,
  ) => EngineMutationResult | null;
  toggleComplete: (
    itemId: string,
    occurrenceFallback?: CalendarItem,
  ) => EngineMutationResult | null;
  bulkShiftToday: (deltaMin: number) => EngineMutationResult | null;
  undo: () => EngineMutationResult | null;
  redo: () => EngineMutationResult | null;
  parseQuickAdd: (input: string) => ParsedQuickAdd | null;
  resetDemoData: () => void;
  dismissToast: () => void;
}

export function useTokizoraEngine(): UseTokizoraEngineResult {
  const bridgeRef = useRef<CoreBridge | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(
    DEFAULT_PREFERENCES,
  );
  const [anchorDate, setAnchorDate] = useState<string>(() =>
    getAnchorDateString(),
  );
  const [revision, setRevision] = useState(0);
  const [activeToast, setActiveToast] = useState<ActiveToast | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    let createdBridge: CoreBridge | null = null;

    CoreBridge.create()
      .then((instance) => {
        if (cancelled) {
          instance.dispose();
          return;
        }
        createdBridge = instance;
        bridgeRef.current = instance;
        const prefs = instance.getPreferences();
        setPreferences(prefs);
        setLoading(false);
        setRevision((r) => r + 1);
      })
      .catch((err: unknown) => {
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
      }
    };
  }, []);

  // Keep current-time horizon accurate every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const quietHoursConfig = useMemo<QuietHoursConfig>(
    () => ({
      startMin: QUIET_START_MIN,
      endMin: QUIET_END_MIN,
      collapsed: preferences.quietHoursCollapsed,
      seamPx: QUIET_SEAM_PX,
      pxPerHour: PX_PER_HOUR,
    }),
    [preferences.quietHoursCollapsed],
  );

  const visibleRangeBounds = useMemo(() => {
    if (preferences.viewMode === 'day') {
      return { startDate: anchorDate, endDate: anchorDate };
    }
    if (preferences.viewMode === 'week') {
      const week = getWeekDates(anchorDate);
      return { startDate: week[0], endDate: week[6] };
    }
    const rolling = getRolling4WeekDates(anchorDate);
    return { startDate: rolling[0], endDate: rolling[rolling.length - 1] };
  }, [anchorDate, preferences.viewMode]);

  const projectedRange = useMemo<ProjectedRange | null>(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return null;
    }
    // `revision` forces recomputation after engine mutations
    void revision;
    return b.projectRange(
      visibleRangeBounds.startDate,
      visibleRangeBounds.endDate,
      preferences.viewTz,
      quietHoursConfig,
    );
  }, [
    loading,
    revision,
    visibleRangeBounds.startDate,
    visibleRangeBounds.endDate,
    preferences.viewTz,
    quietHoursConfig,
  ]);

  const unscheduledItems = useMemo<CalendarItem[]>(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return [];
    }
    void revision;
    return b.listUnscheduled();
  }, [loading, revision]);

  const allItems = useMemo<CalendarItem[]>(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return [];
    }
    void revision;
    return b.listItems();
  }, [loading, revision]);

  const canUndo = useMemo(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return false;
    }
    void revision;
    return b.canUndo();
  }, [loading, revision]);

  const canRedo = useMemo(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return false;
    }
    void revision;
    return b.canRedo();
  }, [loading, revision]);

  const pendingSyncCount = useMemo(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return 0;
    }
    void revision;
    return b.pendingSyncCount();
  }, [loading, revision]);

  const nextSyncDeadlineMs = useMemo<number | null>(() => {
    const b = bridgeRef.current;
    if (!b || loading) {
      return null;
    }
    void revision;
    return b.nextSyncDeadlineMs() ?? null;
  }, [loading, revision]);

  // Flush due sync operations right after the 5-second grace deadline expires
  useEffect(() => {
    const b = bridgeRef.current;
    if (!b || loading || pendingSyncCount === 0 || nextSyncDeadlineMs === null) {
      return;
    }
    const delayMs = Math.max(25, nextSyncDeadlineMs - Date.now() + 30);
    const timer = setTimeout(() => {
      const current = bridgeRef.current;
      if (!current) {
        return;
      }
      const flushed = current.flushDueSync(Date.now());
      if (flushed.length > 0 || current.pendingSyncCount() === 0) {
        setRevision((r) => r + 1);
        setActiveToast((prev) =>
          prev && current.pendingSyncCount() === 0 ? null : prev,
        );
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [loading, pendingSyncCount, nextSyncDeadlineMs, revision]);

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
    const b = bridgeRef.current;
    if (!b) {
      setPreferences((prev) => ({ ...prev, ...patch }));
      return;
    }
    const next = b.updatePreferences(patch);
    setPreferences(next);
  }, []);

  const setViewMode = useCallback(
    (viewMode: ViewMode) => updatePrefs({ viewMode }),
    [updatePrefs],
  );

  const setViewTz = useCallback(
    (viewTz: string) => updatePrefs({ viewTz }),
    [updatePrefs],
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
    (item: CalendarItem): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const res = b.applyCommand({ kind: 'createItem', item }, Date.now());
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
      return res;
    },
    [pushToastFromMutation],
  );

  const updateItem = useCallback(
    (item: CalendarItem): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const existing = b.getItem(item.id);
      if (existing) {
        const res = b.applyCommand({ kind: 'updateItem', item }, Date.now());
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      }
      if (item.recurrenceMasterId) {
        const overrideItem: CalendarItem = {
          ...item,
          id: createItemId('override'),
          rrule: null,
        };
        const res = b.applyCommand(
          { kind: 'createItem', item: overrideItem },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      }
      return null;
    },
    [pushToastFromMutation],
  );

  const deleteItem = useCallback(
    (
      itemId: string,
      occurrenceFallback?: CalendarItem,
    ): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const existing = b.getItem(itemId);
      if (existing) {
        const res = b.applyCommand({ kind: 'deleteItem', itemId }, Date.now());
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      }
      if (occurrenceFallback?.recurrenceMasterId) {
        const cancelledOverride: CalendarItem = {
          ...occurrenceFallback,
          id: createItemId('cancel'),
          rrule: null,
          isCancelled: true,
        };
        const res = b.applyCommand(
          { kind: 'createItem', item: cancelledOverride },
          Date.now(),
        );
        setRevision((r) => r + 1);
        pushToastFromMutation(res);
        return res;
      }
      return null;
    },
    [pushToastFromMutation],
  );

  const scheduleItemOnGrid = useCallback(
    (
      itemId: string,
      dateStr: string,
      startMin: number,
      durationMin: number = 60,
      modeKind: 'fixedUtc' | 'floatingLocal' = 'fixedUtc',
    ): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const timeMode = buildTimeModeForSlot(
        dateStr,
        startMin,
        durationMin,
        modeKind,
        preferences.viewTz,
      );
      const res = b.applyCommand(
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
    (
      itemId: string,
      deltaMin: number,
      occurrenceFallback?: CalendarItem,
    ): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const existing = b.getItem(itemId);
      const source = existing ?? occurrenceFallback;
      if (!source) {
        return null;
      }
      const shiftedMode = shiftTimeModeByMinutes(source.timeMode, deltaMin);
      return updateItem({ ...source, timeMode: shiftedMode });
    },
    [updateItem],
  );

  const toggleComplete = useCallback(
    (
      itemId: string,
      occurrenceFallback?: CalendarItem,
    ): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const existing = b.getItem(itemId);
      const source = existing ?? occurrenceFallback;
      if (!source) {
        return null;
      }
      return updateItem({ ...source, isCompleted: !source.isCompleted });
    },
    [updateItem],
  );

  const bulkShiftToday = useCallback(
    (deltaMin: number): EngineMutationResult | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const currentNow = getNowInTimeZone(preferences.viewTz);
      const targetDate = anchorDate;
      let afterMinute = 0;

      if (targetDate === currentNow.dateStr) {
        const dayProj = b.projectDay(
          targetDate,
          preferences.viewTz,
          quietHoursConfig,
        );
        const hasUpcomingAfterNow = dayProj.timedItems.some(
          (t) =>
            !t.item.isCompleted &&
            !t.item.isCancelled &&
            !t.item.rrule &&
            (t.item.kind === 'event' || t.item.kind === 'task') &&
            t.startMin >= currentNow.minuteOfDay,
        );
        afterMinute = hasUpcomingAfterNow ? currentNow.minuteOfDay : 0;
      }

      const res = b.bulkShiftRemaining(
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

  const undo = useCallback((): EngineMutationResult | null => {
    const b = bridgeRef.current;
    if (!b) {
      return null;
    }
    const res = b.undo(Date.now());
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

  const redo = useCallback((): EngineMutationResult | null => {
    const b = bridgeRef.current;
    if (!b) {
      return null;
    }
    const res = b.redo(Date.now());
    if (res) {
      setRevision((r) => r + 1);
      pushToastFromMutation(res);
    }
    return res;
  }, [pushToastFromMutation]);

  const parseQuickAdd = useCallback(
    (input: string): ParsedQuickAdd | null => {
      const b = bridgeRef.current;
      if (!b) {
        return null;
      }
      const nowLocal = getNowInTimeZone(preferences.viewTz).localDateTimeStr;
      return b.parseQuickAdd(input, nowLocal, preferences.viewTz);
    },
    [preferences.viewTz],
  );

  const resetDemoData = useCallback(() => {
    const b = bridgeRef.current;
    if (!b) {
      return;
    }
    b.resetDemoData();
    setAnchorDate(getAnchorDateString());
    setActiveToast(null);
    setRevision((r) => r + 1);
  }, []);

  const dismissToast = useCallback(() => {
    setActiveToast(null);
  }, []);

  return {
    bridge: bridgeRef.current,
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
