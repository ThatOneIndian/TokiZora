import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type {
  CalendarItem,
  ItemKind,
  ProjectedTimedItem,
  TravelAuto,
} from './src/bridge';
import { BulkShiftBar } from './src/components/BulkShiftBar';
import { CalendarsSheet } from './src/components/CalendarsSheet';
import {
  IcsDropOverlay,
  ImportResultSheet,
} from './src/components/ImportComponents';
import { ItemInspector } from './src/components/ItemInspector';
import type { InspectorTravel } from './src/components/TravelInspectorSection';
import { QuickAddModal } from './src/components/QuickAddModal';
import { RollingWeeks } from './src/components/RollingWeeks';
import { SettingsSheet } from './src/components/SettingsSheet';
import { SheetToastContext } from './src/components/SheetToast';
import type { UndoToastProps } from './src/components/UndoToast';
import { TbdDrawer } from './src/components/TbdDrawer';
import { TimeGrid } from './src/components/TimeGrid';
import { TokizoraIcon } from './src/components/TokizoraIcon';
import { TopBar } from './src/components/TopBar';
import { DesktopPanel } from './src/desktop/DesktopPanel';
import { isPanelWindow, type OpenItemTarget } from './src/desktop/shell';
import { useDesktopShell } from './src/desktop/useDesktopShell';
import { useIcsDropTarget } from './src/hooks/useIcsDropTarget';
import { useKeyboardShortcuts } from './src/hooks/useKeyboardShortcuts';
import { PX_PER_HOUR, useTokizoraEngine } from './src/hooks/useTokizoraEngine';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { buildTimeModeForSlot, createItemId } from './src/utils/dates';
import { planDrawerLayout } from './src/utils/gridWidth';
import { ICS_HELP_TEXT, pickIcsFile } from './src/utils/icsImport';
import { buildLayerColorMap } from './src/utils/layerStyle';
import { resolveSelectedItem } from './src/utils/occurrenceOps';
import { withFluidTimezone } from './src/utils/recurrenceTz';
import { webViewStyle } from './src/utils/webStyle';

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
    <ThemeProvider
      mode={engine.preferences.theme}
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

  useKeyboardShortcuts({
    onToggleQuickAdd: handleToggleQuickAdd,
    onUndo: engine.undo,
    onRedo: engine.redo,
  });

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

  const handleSelectItem = useCallback(
    (item: CalendarItem) => {
      const canonical = engine.bridge
        ? resolveSelectedItem(engine.bridge, item)
        : (engine.allItems.find((candidate) => candidate.id === item.id) ?? item);
      setInspector({ item: canonical, isNew: false });
    },
    [engine.bridge, engine.allItems, setInspector],
  );

  const [openTarget, setOpenTarget] = useState<OpenItemTarget | null>(null);
  useDesktopShell({
    actions: {
      settings: () => setSettingsOpen(true),
      quickAdd: handleToggleQuickAdd,
      importIcs: openImportPicker,
      calendars: () => setCalendarsOpen(true),
      undo: engine.undo,
      redo: engine.redo,
      viewDay: () => engine.setViewMode('day'),
      viewWeek: () => engine.setViewMode('week'),
      viewRolling: () => engine.setViewMode('rolling4w'),
      today: engine.goToday,
      toggleDrawer: engine.toggleTbdDrawer,
      toggleTheme: engine.toggleTheme,
    },
    onEngineChanged: engine.refresh,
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
    engine.importReport !== null;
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
        onUndo={engine.undo}
        onRedo={engine.redo}
        onToggleTbdDrawer={engine.toggleTbdDrawer}
        onToggleTheme={engine.toggleTheme}
        onResetDemo={engine.resetDemoData}
        onOpenImport={openImportPicker}
        onOpenCalendars={() => setCalendarsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        importing={engine.importing}
      />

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
        {engine.preferences.viewMode === 'rolling4w' ? (
          <RollingWeeks
            projectedRange={engine.projectedRange}
            todayDateStr={engine.todayDateStr}
            onSelectItem={handleSelectItem}
            onZoomToDay={handleZoomToDay}
            onEmptySlotClick={handleEmptySlotClick}
            layerColors={layerColors}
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
            onSelectItem={handleSelectItem}
            onNudgeItem={handleNudgeProjected}
            onToggleComplete={handleToggleProjectedComplete}
            onEmptySlotClick={handleEmptySlotClick}
            onDropScheduleItem={handleDropScheduleItem}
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
            onNewTask={() =>
              setInspector({
                item: makeDraftItem(
                  'task',
                  engine.anchorDate,
                  null,
                  engine.preferences.viewTz,
                ),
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

      <ItemInspector
        visible={inspector !== null}
        isNew={inspector?.isNew ?? false}
        initialItem={inspector?.item ?? null}
        viewTz={engine.preferences.viewTz}
        secondaryTimeZones={engine.preferences.secondaryTimeZones}
        defaultDateStr={engine.anchorDate}
        layers={engine.layers}
        onSave={(savedItem, isNew) => {
          if (isNew) {
            engine.createItem(savedItem);
          } else {
            engine.updateItem(savedItem);
          }
        }}
        onDelete={(item) => {
          engine.deleteItem(item.id, item);
        }}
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

      <ImportResultSheet
        report={engine.importReport}
        canUndo={engine.canUndo}
        onUndo={() => void engine.undo()}
        onClose={engine.dismissImportReport}
      />

      <CalendarsSheet
        visible={calendarsOpen}
        layers={engine.layers}
        items={engine.allItems}
        onApplyCommand={engine.applyLayerCommand}
        onPatchSubscription={engine.patchLayerSubscription}
        onImportFile={openImportPicker}
        onClose={() => setCalendarsOpen(false)}
      />

      <SettingsSheet
        visible={settingsOpen}
        enginePreferences={engine.enginePreferences}
        pendingSyncCount={engine.pendingSyncCount}
        viewTz={engine.preferences.viewTz}
        isDark={isDark}
        travel={engine.travel}
        onSetEnginePreferences={(patch) => void engine.setEnginePreferences(patch)}
        onToggleTheme={engine.toggleTheme}
        onClose={() => setSettingsOpen(false)}
      />

      <IcsDropOverlay visible={dragging} />
    </View>
    </SheetToastContext.Provider>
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
