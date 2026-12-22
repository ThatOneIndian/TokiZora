import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type {
  CalendarItem,
  ItemKind,
  ProjectedTimedItem,
  SeriesScope,
  TimeAdjustment,
  TravelAuto,
} from './src/bridge';
import { switchOn } from './src/bridge';
import { BulkShiftBar } from './src/components/BulkShiftBar';
import { SetupSheet, setupPatch } from './src/components/SetupSheet';
import { HolidaySheet } from './src/components/HolidaySheet';
import { isBuiltInItem } from './src/utils/builtInItems';
import { CalendarsSheet } from './src/components/CalendarsSheet';
import {
  IcsDropOverlay,
  ImportResultSheet,
} from './src/components/ImportComponents';
import { ItemInspector } from './src/components/ItemInspector';
import type { InspectorTravel } from './src/components/TravelInspectorSection';
import { QuickAddModal } from './src/components/QuickAddModal';
import { MonthGrid } from './src/components/MonthGrid';
import { InsightsSheet } from './src/components/InsightsSheet';
import { YearGrid } from './src/components/YearGrid';
import { FindTimeSheet } from './src/components/FindTimeSheet';
import { SearchModal } from './src/components/SearchModal';
import { SettingsSheet } from './src/components/SettingsSheet';
import { SheetToastContext } from './src/components/SheetToast';
import type { UndoToastProps } from './src/components/UndoToast';
import { ScopeDialog, type ScopeQuestion } from './src/components/ScopeDialog';
import { AlarmDialog } from './src/components/AlarmDialog';
import { CopyPaste } from './src/components/CopyPaste';
import { TrashKeeper } from './src/components/TrashSection';
import { BackupReminder } from './src/components/BackupReminder';
import { EngineContext } from './src/hooks/engineContext';
import { CloudProvider, useCloudSync } from './src/hooks/useCloudSync';
import { CloudStrip } from './src/components/CloudStrip';
import { useBackupReminder } from './src/hooks/useBackupReminder';
import { TbdDrawer } from './src/components/TbdDrawer';
import { TimeGrid } from './src/components/TimeGrid';
import { TokizoraIcon } from './src/components/TokizoraIcon';
import { OpenedFileSheet } from './src/components/OpenedFileSheet';
import { TripSheet } from './src/components/TripSheet';
import { CountdownLine } from './src/components/CountdownLine';
import { TopBar } from './src/components/TopBar';
import { DesktopPanel } from './src/desktop/DesktopPanel';
import { desktopShell, isPanelWindow, type OpenedFile, type OpenItemTarget } from './src/desktop/shell';
import { useDesktopShell } from './src/desktop/useDesktopShell';
import { useIcsDropTarget } from './src/hooks/useIcsDropTarget';
import { useCardArrows } from './src/hooks/useCardArrows';
import { useKeyboardShortcuts } from './src/hooks/useKeyboardShortcuts';
import { PX_PER_HOUR, useTokizoraEngine } from './src/hooks/useTokizoraEngine';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { buildTimeModeForSlot, createItemId, minuteInZone } from './src/utils/dates';
import { planDrawerLayout } from './src/utils/gridWidth';
import { ICS_HELP_TEXT, pickIcsFile } from './src/utils/icsImport';
import { buildLayerColorMap } from './src/utils/layerStyle';
import { resolveSelectedItem } from './src/utils/occurrenceOps';
import { withFluidTimezone } from './src/utils/recurrenceTz';
import { scopesForEdit } from './src/utils/seriesEdit';
import { webViewStyle } from './src/utils/webStyle';
import { shownTitle } from './src/utils/shownTitle';

interface InspectorSession {
  item: CalendarItem;
  isNew: boolean;
}

function makeDraftItem(
  kind: ItemKind,
  dateStr: string,
  startMin: number | null,
  viewTz: string,
  durationMin: number = 60,
): CalendarItem {
  const isUnscheduled = startMin === null;
  const isContext = kind === 'context';
  const timeMode = isUnscheduled
    ? { kind: 'unscheduled' as const }
    : isContext
      ? { kind: 'allDay' as const, startDate: dateStr, endDate: dateStr }
      : buildTimeModeForSlot(dateStr, startMin, durationMin, 'fixedUtc', viewTz);

  const defaultColor =
    kind === 'task' || kind === 'context'
      ? '#E8C87A'
      : kind === 'tbdDraft'
        ? '#64D2C5'
        : '#7C9EF8';

  return {
    id: createItemId('item'),
    calendarId: 'tokizora-local',
    externalId: null,
    icalUid: null,
    kind,
    title: '',
    notes: '',
    location: '',
    timeMode,
    buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 },
    rrule: null,
    recurrenceMasterId: null,
    originalStartUtc: null,
    isCancelled: false,
    isCompleted: false,
    checklist: [],
    colorHex: defaultColor,
    syncState: 'localOnly',
  };
}

/** `Mon, 11 Jan 2027` in the device's language; holidays are whole days, so no zone is involved. */
function builtInDateLabel(item: CalendarItem): string {
  const { timeMode } = item;
  const date = timeMode.kind === 'allDay' ? timeMode.startDate : item.id.slice(-10);
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
}

export default function App(): React.ReactElement {
  return isPanelWindow() ? <DesktopPanel /> : <TokizoraShellWithSyncedTheme />;
}

function TokizoraShellWithSyncedTheme(): React.ReactElement {
  const engine = useTokizoraEngine();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorSession | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [calendarsOpen, setCalendarsOpen] = useState(false);

  return (
    <EngineContext.Provider value={engine}>
      <ThemeProvider
        mode={engine.drawnTheme}
        onToggle={engine.toggleTheme}
        onSetMode={engine.setThemeMode}
      >
        <TokizoraBoundView
          engine={engine}
          quickAddOpen={quickAddOpen}
          setQuickAddOpen={setQuickAddOpen}
          inspector={inspector}
          setInspector={setInspector}
          settingsOpen={settingsOpen}
          setSettingsOpen={setSettingsOpen}
          calendarsOpen={calendarsOpen}
          setCalendarsOpen={setCalendarsOpen}
        />
      </ThemeProvider>
    </EngineContext.Provider>
  );
}

function TokizoraBoundView({
  engine,
  quickAddOpen,
  setQuickAddOpen,
  inspector,
  setInspector,
  settingsOpen,
  setSettingsOpen,
  calendarsOpen,
  setCalendarsOpen,
}: {
  engine: ReturnType<typeof useTokizoraEngine>;
  settingsOpen: boolean;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  calendarsOpen: boolean;
  setCalendarsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  quickAddOpen: boolean;
  setQuickAddOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspector: InspectorSession | null;
  setInspector: React.Dispatch<React.SetStateAction<InspectorSession | null>>;
}): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const cloud = useCloudSync();
  // Back from a reset mail: the new password is asked for in Settings.
  useEffect(() => {
    if (cloud.recovering) {
      setSettingsOpen(true);
    }
  }, [cloud.recovering, setSettingsOpen]);
  const { width: viewportWidth } = useWindowDimensions();
  const drawerLayout = planDrawerLayout(viewportWidth);
  const layerColors = useMemo(
    () => buildLayerColorMap(engine.layers),
    [engine.layers],
  );

  const handleToggleQuickAdd = useCallback(() => {
    setQuickAddOpen((prev) => !prev);
  }, [setQuickAddOpen]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openImportPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleIcsFile = useCallback(
    (file: Parameters<typeof engine.importIcsFile>[0]) => {
      void engine.importIcsFile(file);
    },
    [engine],
  );

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = pickIcsFile(input.files ? Array.from(input.files) : []);
      if (file) {
        handleIcsFile(file);
      } else if (input.files && input.files.length > 0) {
        engine.showError({
          kind: 'invalidIcs',
          message: `${input.files[0].name} is not an .ics file.`,
        });
      }
      // Allow re-importing the same file after an undo.
      input.value = '';
    },
    [engine, handleIcsFile],
  );

  const { dragging } = useIcsDropTarget(
    handleIcsFile,
    (name) =>
      engine.showError({
        kind: 'invalidIcs',
        message: `${name} is not an .ics file.`,
      }),
    !engine.loading,
  );

  const handleEmptySlotClick = useCallback(
    (dateStr: string, startMin: number, durationMin?: number) => {
      const draft = makeDraftItem(
        'event',
        dateStr,
        startMin,
        engine.preferences.viewTz,
        durationMin,
      );
      setInspector({ item: draft, isNew: true });
    },
    [engine.preferences.viewTz, setInspector],
  );

  const masterOf = useCallback(
    (item: CalendarItem): CalendarItem | null =>
      engine.allItems.find((candidate) => candidate.id === item.recurrenceMasterId) ?? null,
    [engine.allItems],
  );

  const [scopeQuestion, setScopeQuestion] = useState<ScopeQuestion | null>(null);

  /** Stores an edit, first asking which occurrences it is for when the item repeats. */
  const saveEdit = useCallback(
    (base: CalendarItem, item: CalendarItem, onSaved?: () => void) => {
      const finish = async (saving: Promise<unknown>): Promise<void> => {
        if (await saving) {
          onSaved?.();
        }
      };
      if (!masterOf(item)) {
        void finish(engine.updateItem(item));
        return;
      }
      const scopes = scopesForEdit(base, item);
      const apply = (scope: SeriesScope): void => void finish(engine.editSeries(base, item, scope));
      if (scopes.length === 0) {
        onSaved?.();
      } else if (scopes.length === 1 && scopes[0] === 'one') {
        apply('one');
      } else {
        setScopeQuestion({ title: `Change “${shownTitle(base)}”`, scopes, onChoose: apply });
      }
    },
    [engine, masterOf],
  );

  const handleDelete = useCallback(
    (item: CalendarItem) => {
      const master = masterOf(item);
      const remove = (scope: SeriesScope): void => {
        setInspector(null);
        if (scope === 'following') {
          void engine.deleteFollowing(item);
        } else if (scope === 'all' && master) {
          void engine.deleteItem(master.id);
        } else {
          void engine.deleteItem(item.id, item);
        }
      };
      if (master) {
        setScopeQuestion({
          title: `Delete “${shownTitle(item)}”`,
          scopes: ['one', 'following', 'all'],
          destructive: true,
          onChoose: remove,
        });
      } else {
        remove('one');
      }
    },
    [engine, masterOf, setInspector],
  );

  /** A holiday (or a phone calendar's item) opens a read-only card, never the form. */
  const [builtIn, setBuiltIn] = useState<CalendarItem | null>(null);

  const handleSelectItem = useCallback(
    (item: CalendarItem) => {
      if (isBuiltInItem(item)) {
        setBuiltIn(item);
        return;
      }
      const canonical = engine.bridge
        ? resolveSelectedItem(engine.bridge, item)
        : (engine.allItems.find((candidate) => candidate.id === item.id) ?? item);
      // An occurrence shows its series' rule, so that the form can change it.
      const rrule = masterOf(canonical)?.rrule ?? canonical.rrule;
      setInspector({ item: { ...canonical, rrule }, isNew: false });
    },
    [engine.bridge, engine.allItems, masterOf, setInspector],
  );

  const [tripId, setTripId] = useState<string | null>(null);
  const closeTrip = useCallback(() => setTripId(null), []);
  /** On the calendar, a trip opens as its plan; the form is one press further. */
  const handleSelectOnCalendar = useCallback(
    (item: CalendarItem) => {
      const { timeMode } = item;
      if (item.kind === 'context' && timeMode.kind === 'allDay' && timeMode.startDate < timeMode.endDate) {
        setTripId(item.id);
      } else {
        handleSelectItem(item);
      }
    },
    [handleSelectItem],
  );

  const [searchOpen, setSearchOpen] = useState(false);
  const [findTimeOpen, setFindTimeOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useKeyboardShortcuts({
    onToggleQuickAdd: handleToggleQuickAdd,
    onSearch: openSearch,
    onUndo: engine.undo,
    onRedo: engine.redo,
  });
  useCardArrows(engine.todayDateStr);

  const [openedFiles, setOpenedFiles] = useState<OpenedFile[]>([]);
  const nextOpenedFile = useCallback(() => setOpenedFiles((files) => files.slice(1)), []);
  const [openTarget, setOpenTarget] = useState<OpenItemTarget | null>(null);
  useDesktopShell({
    actions: {
      settings: () => setSettingsOpen(true),
      quickAdd: handleToggleQuickAdd,
      search: openSearch,
      findTime: () => setFindTimeOpen(true),
      importIcs: openImportPicker,
      exportIcs: () => void engine.exportIcs(),
      calendars: () => setCalendarsOpen(true),
      undo: engine.undo,
      redo: engine.redo,
      viewDay: () => engine.setViewMode('day'),
      viewWeek: () => engine.setViewMode('week'),
      viewMonth: () => engine.setViewMode('month'),
      viewYear: () => engine.setViewMode('year'),
      today: engine.goToday,
      toggleDrawer: engine.toggleTbdDrawer,
      toggleTheme: engine.toggleTheme,
    },
    onEngineChanged: engine.refresh,
    onFiles: (files) => setOpenedFiles((waiting) => [...waiting, ...files]),
    onOpenItem: (target) => {
      engine.selectDate(target.date);
      setOpenTarget(target.itemId ? target : null);
    },
  });

  // An event picked in the desktop panel opens once its day is projected here.
  useEffect(() => {
    const day = engine.projectedRange?.days.find((d) => d.date === openTarget?.date);
    if (!openTarget || !day) {
      return;
    }
    const item = [
      ...day.timedItems.map((t) => t.item),
      ...day.allDayItems,
      ...day.contextRibbons,
    ].find((candidate) => candidate.id === openTarget.itemId);
    if (item) {
      handleSelectItem(item);
    }
    setOpenTarget(null);
  }, [engine.projectedRange, handleSelectItem, openTarget]);

  const handleScheduleFromDrawer = useCallback(
    (item: CalendarItem) => {
      const targetDay =
        engine.projectedRange?.days.find((d) => d.date === engine.anchorDate) ??
        engine.projectedRange?.days[0];
      const targetDate = targetDay?.date ?? engine.anchorDate;

      let chosenMin = 10 * 60;
      if (targetDay) {
        const candidates = [9, 10, 12, 13, 15, 16, 17, 18].map((h) => h * 60);
        for (const cand of candidates) {
          const candEnd = cand + 60;
          const overlaps = targetDay.timedItems.some(
            (t) => t.effectiveStartMin < candEnd && t.effectiveEndMin > cand,
          );
          if (!overlaps) {
            chosenMin = cand;
            break;
          }
        }
      }

      const modeKind =
        item.colorHex?.toUpperCase() === '#64D2C5'
          ? 'floatingLocal'
          : 'fixedUtc';
      engine.scheduleItemOnGrid(item.id, targetDate, chosenMin, 60, modeKind);
    },
    [engine],
  );

  const handleDropScheduleItem = useCallback(
    (itemId: string, dateStr: string, startMin: number) => {
      const existing =
        engine.bridge?.getItem(itemId) ??
        engine.allItems.find((candidate) => candidate.id === itemId);
      const modeKind =
        existing?.colorHex?.toUpperCase() === '#64D2C5'
          ? 'floatingLocal'
          : 'fixedUtc';
      engine.scheduleItemOnGrid(itemId, dateStr, startMin, 60, modeKind);
    },
    [engine],
  );

  const handleAdjustItem = useCallback(
    (projected: ProjectedTimedItem, by: TimeAdjustment) => {
      const base =
        engine.allItems.find((candidate) => candidate.id === projected.item.id) ?? projected.item;
      void engine.adjustItem(base, by).then((item) => item && saveEdit(base, item));
    },
    [engine, saveEdit],
  );

  const handleNudgeProjected = useCallback(
    (projected: ProjectedTimedItem, deltaMin: number) => {
      engine.nudgeItem(projected.item.id, deltaMin, projected.item);
    },
    [engine],
  );

  const handleToggleProjectedComplete = useCallback(
    (projected: ProjectedTimedItem) => {
      engine.toggleComplete(projected.item.id, projected.item);
    },
    [engine],
  );

  const handleZoomToDay = useCallback(
    (dateStr: string) => {
      engine.selectDate(dateStr);
      engine.setViewMode('day');
    },
    [engine],
  );

  const inspectorMasterId = inspector?.item.recurrenceMasterId ?? null;
  const inspectorSeriesMaster = useMemo(
    () =>
      inspectorMasterId
        ? (engine.allItems.find((candidate) => candidate.id === inspectorMasterId) ?? null)
        : null,
    [engine.allItems, inspectorMasterId],
  );

  const inspectorTravel = useMemo<InspectorTravel | null>(() => {
    if (!inspector || inspector.isNew) {
      return null;
    }
    const item = inspector.item;
    const planKey =
      engine.travel.plans[item.id] || !item.recurrenceMasterId
        ? item.id
        : item.recurrenceMasterId;
    let auto: TravelAuto | null = null;
    for (const day of engine.projectedRange?.days ?? []) {
      const hit = day.timedItems.find((t) => t.item.id === item.id);
      if (hit) {
        auto = hit.travelAuto ?? null;
        break;
      }
    }
    return {
      settings: engine.travel.settings,
      planKey,
      plan: engine.travel.plans[planKey] ?? null,
      auto,
      runner: engine.travel.runner,
      onSetPlan: (key, plan) => void engine.travel.setPlan(key, plan),
      onRefresh: (key) => void engine.travel.refresh(key),
    };
  }, [inspector, engine.travel, engine.projectedRange]);

  const anySheetOpen =
    settingsOpen ||
    calendarsOpen ||
    inspector !== null ||
    findTimeOpen ||
    insightsOpen ||
    tripId !== null ||
    engine.importReport !== null;
  const reminder = useBackupReminder({
    ready: !engine.loading && !engine.error,
    itemCount: engine.allItems.length,
    busy:
      anySheetOpen ||
      engine.setupPending ||
      quickAddOpen ||
      searchOpen ||
      scopeQuestion !== null ||
      openedFiles.length > 0,
    desktop: engine.runtime === 'tauri',
    nowMs: Date.now(),
  });
  const { noteBackup } = reminder;
  const backup = useMemo(
    () => ({
      ...engine.backup,
      // Any successful backup counts for the reminder, from Settings or from the note itself.
      backUpNow: async (): Promise<boolean> => {
        const made = await engine.backup.backUpNow();
        if (made) {
          noteBackup();
        }
        return made;
      },
      // What was open described the calendar that is gone.
      restore: async (text: string): Promise<boolean> => {
        const restored = await engine.backup.restore(text);
        if (restored) {
          setInspector(null);
          closeTrip();
          setScopeQuestion(null);
        }
        return restored;
      },
    }),
    [engine.backup, noteBackup, setInspector, closeTrip],
  );
  const sheetToast: UndoToastProps | null = engine.activeToast
    ? {
        activeToast: engine.activeToast,
        canUndo: engine.canUndo,
        pendingSyncCount: engine.pendingSyncCount,
        nextSyncDeadlineMs: engine.nextSyncDeadlineMs,
        onUndo: engine.undo,
        onDismissToast: engine.dismissToast,
      }
    : null;

  if (engine.loading) {
    return (
      <View style={[styles.centerState, { backgroundColor: tokens.sky }]}>
        <TokizoraIcon size={54} />
        <Text
          style={[
            styles.loadingTitle,
            { fontFamily: typography.editorialFont, color: tokens.goldText },
          ]}
        >
          時空 · Tokizora
        </Text>
        <Text
          style={[
            styles.loadingSub,
            { fontFamily: typography.uiFont, color: tokens.textSecondary },
          ]}
        >
          Time with room to breathe…
        </Text>
      </View>
    );
  }

  if (engine.error || !engine.projectedRange) {
    return (
      <View style={[styles.centerState, { backgroundColor: tokens.sky }]}>
        <TokizoraIcon size={48} />
        <Text
          style={[
            styles.loadingTitle,
            { fontFamily: typography.editorialFont, color: tokens.coralText },
          ]}
        >
          Unable to initialize calendar core
        </Text>
        <Text
          style={[
            styles.loadingSub,
            { fontFamily: typography.uiFont, color: tokens.textSecondary },
          ]}
        >
          {engine.error ?? 'Missing projection state'}
        </Text>
      </View>
    );
  }

  return (
    <CloudProvider value={cloud}>
    <SheetToastContext.Provider value={sheetToast}>
    <View
      style={[
        styles.shell,
        webViewStyle({ overflowY: 'hidden', overflowX: 'hidden' }),
        {
          backgroundColor: tokens.sky,
          height: '100vh' as unknown as number,
        },
      ]}
    >
      <TopBar
        anchorDate={engine.anchorDate}
        viewMode={engine.preferences.viewMode}
        viewTz={engine.preferences.viewTz}
        secondaryTimeZones={engine.preferences.secondaryTimeZones}
        tbdDrawerOpen={engine.preferences.tbdDrawerOpen}
        unscheduledCount={engine.unscheduledItems.length}
        canUndo={engine.canUndo}
        canRedo={engine.canRedo}
        pendingSyncCount={engine.pendingSyncCount}
        nextSyncDeadlineMs={engine.nextSyncDeadlineMs}
        onPrev={engine.goPrev}
        onNext={engine.goNext}
        onToday={engine.goToday}
        onSelectViewMode={engine.setViewMode}
        onSelectViewTz={engine.setViewTz}
        onToggleSecondaryTz={engine.toggleSecondaryTimeZone}
        onSwapPrimaryWithSecondary={engine.swapPrimaryWithSecondary}
        onOpenQuickAdd={() => setQuickAddOpen(true)}
        onOpenSearch={openSearch}
        onOpenFindTime={() => setFindTimeOpen(true)}
        onUndo={engine.undo}
        onRedo={engine.redo}
        onToggleTbdDrawer={engine.toggleTbdDrawer}
        onToggleTheme={engine.toggleTheme}
        onOpenImport={openImportPicker}
        onOpenCalendars={() => setCalendarsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenInsights={switchOn(engine.preferences, 'insights') ? () => setInsightsOpen(true) : undefined}
        importing={engine.importing}
        countdown={<CountdownLine variant="bar" viewMode={engine.preferences.viewMode} onOpen={handleSelectOnCalendar} />}
      />
      <CountdownLine variant="row" viewMode={engine.preferences.viewMode} onOpen={handleSelectOnCalendar} />

      {reminder.visible ? (
        <BackupReminder onBackUp={() => void backup.backUpNow()} onNotNow={reminder.dismiss} />
      ) : null}

      <CloudStrip onReview={() => setSettingsOpen(true)} />

      {React.createElement('input', {
        ref: fileInputRef,
        type: 'file',
        accept: '.ics,.ical,text/calendar',
        'aria-label': 'Import .ics calendar file',
        title: ICS_HELP_TEXT,
        style: { display: 'none' },
        onChange: handleFileInputChange,
        'data-testid': 'ics-file-input',
      })}

      <View style={styles.workspace}>
        {engine.preferences.viewMode === 'year' ? (
          <YearGrid
            onZoomToDay={handleZoomToDay}
            onOpenMonth={(month) => {
              engine.selectDate(`${month}-01`);
              engine.setViewMode('month');
            }}
          />
        ) : engine.preferences.viewMode === 'month' ? (
          <MonthGrid
            month={engine.anchorDate.slice(0, 7)}
            projectedRange={engine.projectedRange}
            todayDateStr={engine.todayDateStr}
            onSelectItem={handleSelectOnCalendar}
            onZoomToDay={handleZoomToDay}
            onEmptySlotClick={handleEmptySlotClick}
            layerColors={layerColors}
            shadeBusy={switchOn(engine.preferences, 'busyShading')}
          />
        ) : (
          <TimeGrid
            projectedRange={engine.projectedRange}
            secondaryTimeZones={engine.preferences.secondaryTimeZones}
            pxPerHour={PX_PER_HOUR}
            todayDateStr={engine.todayDateStr}
            nowMinuteOfDay={engine.nowMinuteOfDay}
            selectedItemId={inspector?.item.id ?? null}
            onSelectDate={engine.selectDate}
            onPromoteTimeZone={engine.swapPrimaryWithSecondary}
            onToggleQuietHours={engine.toggleQuietHours}
            onSelectItem={handleSelectOnCalendar}
            onNudgeItem={handleNudgeProjected}
            onToggleComplete={handleToggleProjectedComplete}
            onEmptySlotClick={handleEmptySlotClick}
            onDropScheduleItem={handleDropScheduleItem}
            onAdjustItem={handleAdjustItem}
            layerColors={layerColors}
          />
        )}

        {engine.preferences.tbdDrawerOpen && (
          <View
            style={
              drawerLayout.overlay
                ? [
                    styles.drawerOverlay,
                    { width: drawerLayout.width, backgroundColor: tokens.sky },
                    webViewStyle({
                      boxShadow: isDark
                        ? '-16px 0 40px rgba(0, 0, 0, 0.5)'
                        : '-12px 0 32px rgba(20, 22, 43, 0.16)',
                    }),
                  ]
                : styles.drawerDocked
            }
          >
          <TbdDrawer
            items={engine.unscheduledItems}
            onClose={engine.toggleTbdDrawer}
            onSelectItem={handleSelectItem}
            onScheduleItem={handleScheduleFromDrawer}
            onToggleComplete={(item) => engine.toggleComplete(item.id, item)}
            onNewTbd={() =>
              setInspector({
                item: makeDraftItem(
                  'tbdDraft',
                  engine.anchorDate,
                  null,
                  engine.preferences.viewTz,
                ),
                isNew: true,
              })
            }
            onNewTask={(bucket) =>
              setInspector({
                item: {
                  ...makeDraftItem(
                    'task',
                    engine.anchorDate,
                    null,
                    engine.preferences.viewTz,
                  ),
                  bucket,
                },
                isNew: true,
              })
            }
          />
          </View>
        )}
      </View>

      <BulkShiftBar
        activeToast={engine.activeToast}
        canUndo={engine.canUndo}
        pendingSyncCount={engine.pendingSyncCount}
        nextSyncDeadlineMs={engine.nextSyncDeadlineMs}
        onBulkShift={engine.bulkShiftToday}
        onUndo={engine.undo}
        onDismissToast={engine.dismissToast}
        hideToast={anySheetOpen}
      />

      <QuickAddModal
        visible={quickAddOpen}
        viewTz={engine.preferences.viewTz}
        secondaryTimeZones={engine.preferences.secondaryTimeZones}
        parseQuickAdd={engine.parseQuickAdd}
        onCommit={(item) => {
          engine.createItem(item);
        }}
        onClose={() => setQuickAddOpen(false)}
      />

      <FindTimeSheet
        visible={findTimeOpen}
        viewTz={engine.preferences.viewTz}
        secondaryTimeZones={engine.preferences.secondaryTimeZones}
        revision={engine.revision}
        find={engine.findTime}
        onPick={(time, travelMin) => {
          setFindTimeOpen(false);
          engine.selectDate(time.date);
          setInspector({
            item: {
              ...makeDraftItem('event', time.date, minuteInZone(time.startUtc, engine.preferences.viewTz), engine.preferences.viewTz),
              timeMode: { kind: 'fixedUtc', startUtc: time.startUtc, endUtc: time.endUtc },
              buffers: { prepMin: 0, travelMin, recoveryMin: travelMin },
            },
            isNew: true,
          });
        }}
        onClose={() => setFindTimeOpen(false)}
      />

      <AlarmDialog />
      <CopyPaste />
      <TrashKeeper />

      <SearchModal
        visible={searchOpen}
        layerColors={layerColors}
        onOpen={(hit) => {
          if (hit.date) {
            engine.selectDate(hit.date);
          }
          if (hit.item) {
            handleSelectItem(hit.item);
          } else {
            engine.setViewMode('day');
          }
        }}
        onClose={() => setSearchOpen(false)}
      />

      <OpenedFileSheet
        name={openedFiles[0]?.name ?? null}
        onAdd={() => {
          const { name, size, text } = openedFiles[0];
          handleIcsFile({
            name,
            size,
            text: async () => {
              if (text === null) {
                throw new Error('That file could not be read.');
              }
              return text;
            },
          });
          nextOpenedFile();
        }}
        onClose={nextOpenedFile}
      />

      <TripSheet
        tripId={tripId}
        layerColors={layerColors}
        revision={engine.revision}
        load={engine.tripPlan}
        onOpenItem={handleSelectItem}
        onOpenDay={(date) => {
          closeTrip();
          engine.selectDate(date);
        }}
        onAdd={(date) => handleEmptySlotClick(date, 10 * 60)}
        onNew={(id, date) =>
          setInspector({
            item: { ...makeDraftItem('event', date, 10 * 60, engine.preferences.viewTz), tripId: id },
            isNew: true,
          })
        }
        onEdit={handleSelectItem}
        onClose={closeTrip}
      />

      <ItemInspector
        visible={inspector !== null}
        isNew={inspector?.isNew ?? false}
        initialItem={inspector?.item ?? null}
        viewTz={engine.preferences.viewTz}
        secondaryTimeZones={engine.preferences.secondaryTimeZones}
        defaultDateStr={engine.anchorDate}
        layers={engine.layers}
        onSave={(savedItem, isNew) => {
          if (isNew || !inspector) {
            void engine.createItem(savedItem);
            setInspector(null);
          } else {
            saveEdit(inspector.item, savedItem, () => setInspector(null));
          }
        }}
        onDelete={handleDelete}
        onDuplicate={(item) =>
          void engine.duplicateItem(item).then((copy) => {
            if (copy) {
              setInspector({ item: copy, isNew: true });
            }
          })
        }
        onExport={(item) => void engine.exportIcs({ itemId: item.recurrenceMasterId ?? item.id })}
        onClose={() => setInspector(null)}
        seriesMaster={inspectorSeriesMaster}
        travel={inspectorTravel}
        onSetSeriesFluid={(fluid) => {
          if (inspectorSeriesMaster) {
            void engine.updateItem(
              withFluidTimezone(inspectorSeriesMaster, fluid, engine.preferences.viewTz),
            );
          }
        }}
      />

      <ScopeDialog question={scopeQuestion} onClose={() => setScopeQuestion(null)} />

      <ImportResultSheet
        report={engine.importReport}
        canUndo={engine.canUndo}
        onUndo={() => void engine.undo()}
        onClose={engine.dismissImportReport}
      />

      {engine.setupPending ? (
        <SetupSheet
          visible
          theme={engine.preferences.theme}
          enginePreferences={engine.enginePreferences}
          deviceWeekStart={engine.deviceLocale.weekStart}
          holidayCalendars={engine.holidayCalendars}
          offerAlerts={engine.runtime === 'tauri'}
          onPreviewTheme={engine.setThemeMode}
          onDone={(choices) => {
            void engine.finishSetup(setupPatch(choices));
            if (choices.alerts) {
              // The system asks for permission here; a refusal leaves alerts off, quietly.
              void desktopShell.updateSettings({ alertsEnabled: true }).catch(() => undefined);
            }
          }}
          onSkip={() => void engine.finishSetup({})}
        />
      ) : null}

      <HolidaySheet
        item={builtIn}
        calendars={engine.holidayCalendars}
        dateLabel={builtIn ? builtInDateLabel(builtIn) : ''}
        onClose={() => setBuiltIn(null)}
      />

      <CalendarsSheet
        visible={calendarsOpen}
        layers={engine.layers}
        items={engine.allItems}
        holidayCalendars={engine.holidayCalendars}
        onSetHolidays={(holidays) => void engine.setEnginePreferences({ holidays })}
        onApplyCommand={engine.applyLayerCommand}
        onPatchSubscription={engine.patchLayerSubscription}
        onImportFile={openImportPicker}
        onExport={(calendarId) => void engine.exportIcs({ calendarId })}
        onClose={() => setCalendarsOpen(false)}
      />

      <SettingsSheet
        visible={settingsOpen}
        enginePreferences={engine.enginePreferences}
        deviceWeekStart={engine.deviceLocale.weekStart}
        viewTz={engine.preferences.viewTz}
        theme={engine.preferences.theme}
        travel={engine.travel}
        backup={backup}
        onSetEnginePreferences={(patch) => void engine.setEnginePreferences(patch)}
        onSetTheme={engine.setThemeMode}
        onClose={() => setSettingsOpen(false)}
      />

      <InsightsSheet visible={insightsOpen} onClose={() => setInsightsOpen(false)} />

      <IcsDropOverlay visible={dragging} />
    </View>
    </SheetToastContext.Provider>
    </CloudProvider>
  );
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    width: '100%',
  },
  workspace: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
    minWidth: 0,
  },
  drawerDocked: {
    flexDirection: 'row',
  },
  drawerOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 35,
  },
  centerState: {
    flex: 1,
    minHeight: '100vh' as unknown as number,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  loadingTitle: {
    fontSize: 28,
    fontWeight: '500',
  },
  loadingSub: {
    fontSize: 14,
  },
});
