import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { switchOn } from '../bridge';
import type {
  CalendarItem,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
} from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { useSky } from '../hooks/useSky';
import { busyShade, busyWords } from '../utils/busyShade';
import { principalPhaseName } from '../utils/moon';
import { formatClockShort } from '../utils/clock';
import { formatDayHeaderParts } from '../utils/dates';
import { resolveCardAccent, softTint } from '../utils/layerStyle';
import { planGridWidth } from '../utils/gridWidth';
import { shouldCollapseTopBar } from '../utils/sheetLayout';
import { isRepeating, softEdge, softFill } from '../utils/soften';
import { noteWords } from '../utils/dayNotes';
import { isBuiltInItem } from '../utils/builtInItems';
import { copiesSpoken } from '../utils/copies';
import { tentativeSpoken } from '../utils/tentative';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { ContextRibbon } from './ContextRibbon';
import { MoonDisc } from './MoonDisc';
import { CopyStrips } from './CopyStrips';
import { TentativeMark } from './TentativeMark';
import { shownTitle } from '../utils/shownTitle';

export interface MonthGridProps {
  /** `YYYY-MM`; days of the months around it are dimmed. */
  month: string;
  projectedRange: ProjectedRange;
  todayDateStr: string;
  onSelectItem: (item: CalendarItem) => void;
  onZoomToDay: (dateStr: string) => void;
  onEmptySlotClick: (dateStr: string, startMin: number) => void;
  /** calendarId -> effective layer colour, for all-day pills. */
  layerColors?: Record<string, string>;
  /** Tint the busier days (Settings > Shade busy days). */
  shadeBusy?: boolean;
}

const MAX_VISIBLE_PILLS = 3;

interface CellPillEntry {
  key: string;
  readOnly: boolean;
  busyOnly: boolean;
  item: CalendarItem;
  timeLabel: string;
  accentColor: string;
  bgTint: string;
  isFloating: boolean;
  repeats: boolean;
}

function resolvePillColors(
  item: CalendarItem,
  isFloating: boolean,
  tokens: ReturnType<typeof useTheme>['tokens'],
): { accentColor: string; bgTint: string } {
  if (item.colorHex) {
    if (item.colorHex.toUpperCase() === '#E684A7') {
      return { accentColor: tokens.rose, bgTint: tokens.roseSoft };
    }
    if (item.colorHex.toUpperCase() === '#E8C87A') {
      return { accentColor: tokens.gold, bgTint: tokens.goldSoft };
    }
    if (item.colorHex.toUpperCase() === '#64D2C5') {
      return { accentColor: tokens.teal, bgTint: tokens.tealSoft };
    }
    if (item.colorHex.toUpperCase() === '#7C9EF8') {
      return { accentColor: tokens.blue, bgTint: tokens.blueSoft };
    }
  }
  if (isFloating) {
    return { accentColor: tokens.teal, bgTint: tokens.tealSoft };
  }
  if (item.kind === 'task') {
    return { accentColor: tokens.gold, bgTint: tokens.goldSoft };
  }
  return { accentColor: tokens.blue, bgTint: tokens.blueSoft };
}

function buildCellPills(
  day: ProjectedDay,
  tokens: ReturnType<typeof useTheme>['tokens'],
  layerColors: Record<string, string> = {},
): CellPillEntry[] {
  const entries: CellPillEntry[] = [];

  for (const allDay of day.allDayItems) {
    const layerHex = layerColors[allDay.calendarId];
    const colors = layerHex
      ? {
          accentColor: resolveThemeAccent(layerHex, tokens),
          bgTint: softTint(layerHex, tokens.blueSoft),
        }
      : resolvePillColors(allDay, false, tokens);
    entries.push({
      key: `allday-${allDay.id}`,
      readOnly: false,
      busyOnly: false,
      item: allDay,
      timeLabel: 'ALL DAY',
      accentColor: colors.accentColor,
      bgTint: colors.bgTint,
      isFloating: false,
      repeats: isRepeating(allDay),
    });
  }

  for (const timed of day.timedItems as ProjectedTimedItem[]) {
    const accent = resolveCardAccent(timed, tokens);
    const colors =
      accent.tone === 'busy'
        ? { accentColor: accent.color, bgTint: tokens.surface }
        : accent.tone === 'layer'
          ? {
              accentColor: accent.color,
              bgTint: softTint(timed.layerColor ?? '', tokens.blueSoft),
            }
          : resolvePillColors(timed.item, timed.isFloating, tokens);
    entries.push({
      readOnly: !!timed.readOnly,
      busyOnly: !!timed.busyOnly,
      key: timed.occurrenceId,
      item: timed.item,
      // `2 PM` on the hour: the pill is narrow.
      timeLabel: formatClockShort(timed.startMin),
      accentColor: colors.accentColor,
      bgTint: colors.bgTint,
      isFloating: timed.isFloating,
      repeats: !timed.busyOnly && isRepeating(timed.item, timed.isRecurring),
    });
  }

  return entries;
}

export function MonthGrid({
  month,
  projectedRange,
  todayDateStr,
  onSelectItem,
  onZoomToDay,
  onEmptySlotClick,
  layerColors,
  shadeBusy = true,
}: MonthGridProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const sky = useSky(projectedRange.startDate, projectedRange.endDate);
  const soften = switchOn(useEngine().preferences, 'softenRepeating');
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  // On a phone the whole week fits: titles alone, as in the phone apps.
  const isNarrow = shouldCollapseTopBar(containerSize.width);
  const plan = planGridWidth(containerSize.width, 0, 7);
  const { minContentWidth } = plan;
  const needsHorizontalScroll = plan.needsHorizontalScroll && !isNarrow;

  const weeks = useMemo(() => {
    const rows: ProjectedDay[][] = [];
    for (let i = 0; i < projectedRange.days.length; i += 7) {
      rows.push(projectedRange.days.slice(i, i + 7));
    }
    return rows;
  }, [projectedRange.days]);

  // The first week's days name the columns, so the header always agrees with the cells.
  const weekdayHeaders = projectedRange.days
    .slice(0, 7)
    .map((day) => formatDayHeaderParts(day.date).weekdayShort.toUpperCase());

  const grid = (
    <View
      style={[
        needsHorizontalScroll
          ? [
              styles.containerFixed,
              { width: minContentWidth, height: containerSize.height },
            ]
          : styles.container,
        { backgroundColor: tokens.sky },
      ]}
    >
      {/* Sticky Weekday Column Header */}
      <View
        style={[
          styles.weekdayHeaderRow,
          glassBlurStyle(),
          {
            backgroundColor: tokens.glassStrong,
            borderBottomColor: tokens.border,
          },
        ]}
      >
        {weekdayHeaders.map((label, idx) => (
          <View
            key={label}
            style={[
              styles.weekdayHeaderCell,
              idx < weekdayHeaders.length - 1 && {
                borderRightWidth: 1,
                borderRightColor: tokens.border,
              },
            ]}
          >
            <Text
              style={[
                styles.weekdayHeaderText,
                { fontFamily: typography.uiFont, color: tokens.textTertiary },
              ]}
            >
              {label}
            </Text>
          </View>
        ))}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {weeks.map((weekDays, weekIdx) => {
          const weekContexts: CalendarItem[] = [];
          const seenCtxIds = new Set<string>();
          for (const d of weekDays) {
            for (const ctx of d.contextRibbons) {
              if (!seenCtxIds.has(ctx.id)) {
                seenCtxIds.add(ctx.id);
                weekContexts.push(ctx);
              }
            }
          }

          return (
            <View
              key={weekDays[0]?.date ?? `week-${weekIdx}`}
              style={[
                styles.weekRow,
                {
                  borderBottomColor: tokens.border,
                  backgroundColor: tokens.surface,
                },
              ]}
            >
              {/* Multi-day Context Ribbon strip for this week */}
              {weekContexts.length > 0 && (
                <View
                  style={[
                    styles.weekRibbonBand,
                    { borderBottomColor: tokens.border },
                  ]}
                >
                  <ContextRibbon
                    days={weekDays}
                    contextRibbons={weekContexts}
                    onPressItem={onSelectItem}
                    compact
                  />
                </View>
              )}

              {/* 7 Day Cells */}
              <View style={styles.weekCellsRow}>
                {weekDays.map((day, colIdx) => {
                  const parts = formatDayHeaderParts(day.date);
                  const isToday = day.date === todayDateStr;
                  const shade = shadeBusy ? busyShade(day.busyLevel, tokens.goldSoft) : undefined;
                  const moon = sky?.byDate[day.date];
                  const phase = principalPhaseName(moon);
                  const spoken = [busyWords(day.busyLevel), phase, noteWords(day.dayNotes?.length ?? 0)].filter(Boolean).map((word) => `, ${word}`).join('');
                  const pills = buildCellPills(day, tokens, layerColors);
                  const visiblePills = pills.slice(0, MAX_VISIBLE_PILLS);
                  const overflowCount = Math.max(
                    0,
                    pills.length - MAX_VISIBLE_PILLS,
                  );

                  return (
                    <View
                      key={day.date}
                      {...({ dataSet: { pasteDate: day.date, cardDay: day.date } } as object)}
                      style={[
                        styles.dayCell,
                        isNarrow && styles.dayCellNarrow,
                        !day.date.startsWith(month) && { opacity: 0.45 },
                        colIdx < weekDays.length - 1 && {
                          borderRightWidth: 1,
                          borderRightColor: tokens.border,
                        },
                        (shade ?? isToday) && {
                          backgroundColor:
                            shade ??
                            (isDark ? 'rgba(232, 200, 122, 0.045)' : 'rgba(181, 139, 46, 0.055)'),
                        },
                      ]}
                    >
                      {/* Cell Top Row: Date number + quick add trigger */}
                      <View style={styles.cellTopRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Open day view for ${day.date}${spoken}`}
                          onPress={() => onZoomToDay(day.date)}
                          style={[
                            styles.cellDateBadge,
                            webViewStyle({ cursor: 'pointer' }),
                            isToday && {
                              backgroundColor: tokens.goldSoft,
                              borderColor: tokens.gold,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.cellDateText,
                              typography.tabularNumsStyle,
                              {
                                fontFamily: typography.uiFont,
                                color: isToday
                                  ? tokens.goldText
                                  : tokens.textPrimary,
                                fontWeight: isToday ? '700' : '600',
                              },
                            ]}
                          >
                            {parts.isFirstOfMonth
                              ? `${parts.monthShort} ${parts.dayNumber}`
                              : parts.dayNumber}
                          </Text>
                          {phase && moon && sky ? (
                            <MoonDisc size={10} lit={moon.moon.lit} isWaxing={moon.moon.isWaxing} lat={sky.lat} />
                          ) : null}
                        </Pressable>

                        {isNarrow ? null : <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Add event on ${day.date}`}
                          onPress={() => onEmptySlotClick(day.date, 9 * 60)}
                          style={({ pressed }) => [
                            styles.cellAddBtn,
                            webViewStyle({ cursor: 'pointer' }),
                            { borderColor: tokens.border },
                            pressed && { opacity: 0.7 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.cellAddText,
                              { color: tokens.textTertiary },
                            ]}
                          >
                            +
                          </Text>
                        </Pressable>}
                      </View>

                      {/* Scannable Event Title Pills (Zero Mystery Dots) */}
                      <View style={styles.pillsStack}>
                        {visiblePills.map((pill) => (
                          <Pressable
                            key={pill.key}
                            {...({ dataSet: { eventCard: pill.item.id } } as object)}
                            accessibilityRole="button"
                            accessibilityLabel={`${pill.timeLabel} ${pill.busyOnly ? 'Busy' : shownTitle(pill.item)}${pill.readOnly || isBuiltInItem(pill.item) ? ', read-only' : ''}${tentativeSpoken(pill.item)}${copiesSpoken(pill.item)}`}
                            onPress={() => onSelectItem(pill.item)}
                            style={({ pressed }) => [
                              styles.eventPill,
                              isNarrow && styles.eventPillNarrow,
                              webViewStyle({ cursor: 'pointer' }),
                              {
                                backgroundColor: soften && pill.repeats ? softFill(pill.bgTint) : pill.bgTint,
                                borderColor: soften && pill.repeats ? softEdge(tokens.border) : tokens.border,
                                borderLeftColor: pill.accentColor,
                                opacity: pill.item.isCompleted ? 0.58 : 1,
                              },
                              pressed && { opacity: 0.75 },
                            ]}
                          >
                            <Text
                              style={[
                                styles.pillTime,
                                typography.tabularNumsStyle,
                                {
                                  fontFamily: typography.uiFont,
                                  color: tokens.textSecondary,
                                },
                              ]}
                            >
                              {isNarrow ? null : pill.timeLabel}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.pillTitle,
                                pill.item.isCompleted && styles.completedText,
                                {
                                  fontFamily: typography.uiFont,
                                  color: tokens.textPrimary,
                                },
                              ]}
                            >
                              {pill.busyOnly ? 'Busy' : shownTitle(pill.item) || 'Untitled item'}
                            </Text>
                            <TentativeMark item={pill.item} fontSize={11.5} lineHeight={14} />
                            <CopyStrips item={pill.item} />
                            {pill.readOnly && !pill.busyOnly && (
                              <Text
                                accessibilityLabel="Read-only"
                                style={[styles.pillLocalTag, { color: tokens.textSecondary }]}
                              >
                                🔒
                              </Text>
                            )}
                            {pill.isFloating && (
                              <Text
                                style={[
                                  styles.pillLocalTag,
                                  {
                                    fontFamily: typography.uiFont,
                                    color: tokens.tealText,
                                  },
                                ]}
                              >
                                L
                              </Text>
                            )}
                          </Pressable>
                        ))}

                        {overflowCount > 0 && (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Show ${overflowCount} more items on ${day.date}`}
                            onPress={() => onZoomToDay(day.date)}
                            style={[
                              styles.morePill,
                              webViewStyle({ cursor: 'pointer' }),
                              {
                                backgroundColor: tokens.elevated,
                                borderColor: tokens.borderHover,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.moreText,
                                typography.tabularNumsStyle,
                                {
                                  fontFamily: typography.uiFont,
                                  color: tokens.goldText,
                                },
                              ]}
                            >
                              +{overflowCount}{isNarrow ? '' : ' more'}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View
      style={styles.outer}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setContainerSize((prev) =>
          prev.width === width && prev.height === height ? prev : { width, height },
        );
      }}
    >
      {needsHorizontalScroll ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          style={styles.outer}
          contentContainerStyle={styles.hScrollContent}
        >
          {grid}
        </ScrollView>
      ) : (
        grid
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  hScrollContent: {
    flexGrow: 1,
  },
  container: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  containerFixed: {
    minHeight: 0,
  },
  weekdayHeaderRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  weekdayHeaderCell: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    alignItems: 'center',
  },
  weekdayHeaderText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.8,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 96,
  },
  weekRow: {
    flexGrow: 1,
    borderBottomWidth: 1,
  },
  weekRibbonBand: {
    paddingVertical: 4,
    paddingHorizontal: 2,
    borderBottomWidth: 1,
  },
  weekCellsRow: {
    flexDirection: 'row',
    flexGrow: 1,
    minHeight: 98,
  },
  dayCell: {
    flex: 1,
    minWidth: 0,
    padding: 6,
    gap: 6,
  },
  dayCellNarrow: { padding: 2, gap: 3 },
  eventPillNarrow: { paddingHorizontal: 3, gap: 0, borderLeftWidth: 2 },
  cellTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cellDateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  cellDateText: {
    fontSize: 12,
  },
  cellAddBtn: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellAddText: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 15,
  },
  pillsStack: {
    gap: 4,
  },
  eventPill: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 3.5,
    borderRadius: 5,
    borderWidth: 1,
    borderLeftWidth: 3,
    overflow: 'hidden',
  },
  pillTime: {
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 14,
    flexShrink: 0,
  },
  pillTitle: {
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 14,
    flex: 1,
    minWidth: 0,
  },
  completedText: {
    textDecorationLine: 'line-through',
  },
  pillLocalTag: {
    fontSize: 9,
    fontWeight: '700',
    flexShrink: 0,
  },
  morePill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
  },
  moreText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
});
