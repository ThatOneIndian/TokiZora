import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { CalendarItem, ItemKind, ProjectedTimedItem } from './src/bridge';
import { BulkShiftBar } from './src/components/BulkShiftBar';
import { ItemInspector } from './src/components/ItemInspector';
import { QuickAddModal } from './src/components/QuickAddModal';
import { RollingWeeks } from './src/components/RollingWeeks';
import { TbdDrawer } from './src/components/TbdDrawer';
import { TimeGrid } from './src/components/TimeGrid';
import { TokizoraIcon } from './src/components/TokizoraIcon';
import { TopBar } from './src/components/TopBar';
import { useKeyboardShortcuts } from './src/hooks/useKeyboardShortcuts';
import { PX_PER_HOUR, useTokizoraEngine } from './src/hooks/useTokizoraEngine';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { buildTimeModeForSlot, createItemId } from './src/utils/dates';
import { planDrawerLayout } from './src/utils/gridWidth';
import { resolveSelectedItem } from './src/utils/occurrenceOps';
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
): CalendarItem {
  const isUnscheduled = startMin === null;
  const isContext = kind === 'context';
  const timeMode = isUnscheduled
    ? { kind: 'unscheduled' as const }
    : isContext
      ? { kind: 'allDay' as const, startDate: dateStr, endDate: dateStr }
      : buildTimeModeForSlot(dateStr, startMin, 60, 'fixedUtc', viewTz);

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
  return <TokizoraShellWithSyncedTheme />;
}

function TokizoraShellWithSyncedTheme(): React.ReactElement {
  const engine = useTokizoraEngine();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorSession | null>(null);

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
}: {
  engine: ReturnType<typeof useTokizoraEngine>;
  quickAddOpen: boolean;
  setQuickAddOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspector: InspectorSession | null;
  setInspector: React.Dispatch<React.SetStateAction<InspectorSession | null>>;
}): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const { width: viewportWidth } = useWindowDimensions();
  const drawerLayout = planDrawerLayout(viewportWidth);

  const handleToggleQuickAdd = useCallback(() => {
    setQuickAddOpen((prev) => !prev);
  }, [setQuickAddOpen]);

  const handleEscape = useCallback(() => {
    if (quickAddOpen) {
      setQuickAddOpen(false);
      return;
    }
    if (inspector) {
      setInspector(null);
    }
  }, [quickAddOpen, inspector, setQuickAddOpen, setInspector]);

  useKeyboardShortcuts({
    onToggleQuickAdd: handleToggleQuickAdd,
    onUndo: engine.undo,
    onRedo: engine.redo,
    onEscape: handleEscape,
  });

  const handleEmptySlotClick = useCallback(
    (dateStr: string, startMin: number) => {
      const draft = makeDraftItem(
        'event',
        dateStr,
        startMin,
        engine.preferences.viewTz,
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
      />

      <View style={styles.workspace}>
        {engine.preferences.viewMode === 'rolling4w' ? (
          <RollingWeeks
            projectedRange={engine.projectedRange}
            todayDateStr={engine.todayDateStr}
            onSelectItem={handleSelectItem}
            onZoomToDay={handleZoomToDay}
            onEmptySlotClick={handleEmptySlotClick}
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
      />
    </View>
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
