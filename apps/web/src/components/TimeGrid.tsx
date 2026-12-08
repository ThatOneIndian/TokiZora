import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type {
  CalendarItem,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
  QuietHoursSummary,
} from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import {
  formatDayHeaderParts,
  formatMinutes,
  getTimezoneOption,
  gridYToMinute,
  minuteToGridY,
} from '../utils/dates';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { ContextRibbon } from './ContextRibbon';
import { EventCard } from './EventCard';

export interface TimeGridProps {
  projectedRange: ProjectedRange;
  pxPerHour: number;
  todayDateStr: string;
  nowMinuteOfDay: number;
  selectedItemId: string | null;
  onSelectDate: (dateStr: string) => void;
  onToggleQuietHours: () => void;
  onSelectItem: (item: CalendarItem) => void;
  onNudgeItem: (projected: ProjectedTimedItem, deltaMin: number) => void;
  onToggleComplete: (projected: ProjectedTimedItem) => void;
  onEmptySlotClick: (dateStr: string, startMin: number) => void;
  onDropScheduleItem: (itemId: string, dateStr: string, startMin: number) => void;
}

interface DragPreviewState {
  dateStr: string;
  startMin: number;
}

const ALL_HOURS = Array.from({ length: 24 }, (_, i) => i);

export function TimeGrid({
  projectedRange,
  pxPerHour,
  todayDateStr,
  nowMinuteOfDay,
  selectedItemId,
  onSelectDate,
  onToggleQuietHours,
  onSelectItem,
  onNudgeItem,
  onToggleComplete,
  onEmptySlotClick,
  onDropScheduleItem,
}: TimeGridProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);

  const days: ProjectedDay[] = projectedRange.days;
  const fallbackQuiet: QuietHoursSummary = {
    startMin: 0,
    endMin: 360,
    collapsed: true,
    seamPx: 28,
    gridStartMin: 360,
    totalGridPx: 28 + 18 * pxPerHour,
    hiddenItemCount: 0,
    label: '✦ 6 quiet hours',
  };
  const quietHours = days[0]?.quietHours ?? fallbackQuiet;
  const totalGridPx = quietHours.totalGridPx;

  const totalHiddenQuietCount = useMemo(
    () => days.reduce((acc, d) => acc + d.quietHours.hiddenItemCount, 0),
    [days],
  );

  const visibleHours = useMemo(() => {
    if (!quietHours.collapsed) {
      return ALL_HOURS;
    }
    const qStartHour = Math.floor(quietHours.startMin / 60);
    const qEndHour = Math.ceil(quietHours.endMin / 60);
    return ALL_HOURS.filter((h) => h < qStartHour || h >= qEndHour);
  }, [quietHours.collapsed, quietHours.startMin, quietHours.endMin]);

  const hasAnyAllDay = useMemo(
    () => days.some((d) => d.allDayItems.length > 0),
    [days],
  );

  const tzOption = getTimezoneOption(projectedRange.viewTz);
  const seamTopPx = minuteToGridY(quietHours.startMin, quietHours, pxPerHour);
  const nowTopPx = minuteToGridY(nowMinuteOfDay, quietHours, pxPerHour);
  const showNowInGutter = days.some((d) => d.date === todayDateStr);

  const computeDropMinute = (e: React.DragEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = e.clientY - rect.top;
    return gridYToMinute(relY, quietHours, pxPerHour, 15);
  };

  return (
    <View style={[styles.container, { backgroundColor: tokens.sky }]}>
      {/* Sticky Day Header + Context Ribbons */}
      <View
        style={[
          styles.stickyHeader,
          glassBlurStyle(16),
          {
            backgroundColor: tokens.glassStrong,
            borderBottomColor: tokens.border,
          },
        ]}
      >
        <View style={styles.dayHeaderRow}>
          <View
            style={[
              styles.gutterHeaderCell,
              { borderRightColor: tokens.border },
            ]}
          >
            <Text
              style={[
                styles.tzBadgeText,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.teal },
              ]}
            >
              {tzOption.shortLabel}
            </Text>
          </View>

          <View style={styles.dayHeadersColumns}>
            {days.map((day, idx) => {
              const parts = formatDayHeaderParts(day.date);
              const isToday = day.date === todayDateStr;
              return (
                <Pressable
                  key={day.date}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${day.date}`}
                  onPress={() => onSelectDate(day.date)}
                  style={[
                    styles.dayHeaderCell,
                    webViewStyle({ cursor: 'pointer' }),
                    idx < days.length - 1 && {
                      borderRightWidth: 1,
                      borderRightColor: tokens.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.weekdayText,
                      {
                        fontFamily: typography.uiFont,
                        color: isToday ? tokens.gold : tokens.textMuted,
                      },
                    ]}
                  >
                    {parts.weekdayShort.toUpperCase()}
                  </Text>
                  <View
                    style={[
                      styles.dayNumberBadge,
                      isToday && {
                        backgroundColor: tokens.goldSoft,
                        borderColor: tokens.gold,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayNumberText,
                        typography.tabularNumsStyle,
                        {
                          fontFamily: typography.uiFont,
                          color: isToday ? tokens.gold : tokens.textPrimary,
                          fontWeight: isToday ? '700' : '500',
                        },
                      ]}
                    >
                      {parts.isFirstOfMonth
                        ? `${parts.monthShort} ${parts.dayNumber}`
                        : parts.dayNumber}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Multi-day Context Ribbons */}
        {projectedRange.contextRibbons.length > 0 && (
          <View
            style={[
              styles.ribbonRow,
              { borderTopColor: tokens.border },
            ]}
          >
            <View
              style={[
                styles.gutterRibbonSpacer,
                { borderRightColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.gutterMiniLabel,
                  { fontFamily: typography.uiFont, color: tokens.textMuted },
                ]}
              >
                CTX
              </Text>
            </View>
            <View style={styles.ribbonColumns}>
              <ContextRibbon
                days={days}
                contextRibbons={projectedRange.contextRibbons}
                onPressItem={onSelectItem}
              />
            </View>
          </View>
        )}

        {/* Compact All-Day Row */}
        {hasAnyAllDay && (
          <View
            style={[
              styles.allDayRow,
              { borderTopColor: tokens.border },
            ]}
          >
            <View
              style={[
                styles.gutterRibbonSpacer,
                { borderRightColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.gutterMiniLabel,
                  { fontFamily: typography.uiFont, color: tokens.textMuted },
                ]}
              >
                DAY
              </Text>
            </View>
            <View style={styles.allDayColumns}>
              {days.map((day, idx) => (
                <View
                  key={day.date}
                  style={[
                    styles.allDayCell,
                    idx < days.length - 1 && {
                      borderRightWidth: 1,
                      borderRightColor: tokens.border,
                    },
                  ]}
                >
                  {day.allDayItems.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => onSelectItem(item)}
                      style={[
                        styles.allDayPill,
                        webViewStyle({ cursor: 'pointer' }),
                        {
                          backgroundColor: tokens.blueSoft,
                          borderColor: tokens.border,
                          borderLeftColor: item.colorHex ?? tokens.blue,
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.allDayText,
                          {
                            fontFamily: typography.uiFont,
                            color: tokens.textPrimary,
                          },
                        ]}
                      >
                        {item.title}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* Scrollable Time Canvas */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        <View
          style={[
            styles.gridBody,
            { height: totalGridPx, backgroundColor: tokens.surface },
          ]}
        >
          {/* Left Hour Gutter */}
          <View
            style={[
              styles.gutterColumn,
              {
                height: totalGridPx,
                backgroundColor: tokens.sky,
                borderRightColor: tokens.border,
              },
            ]}
          >
            {visibleHours.map((hour) => {
              const topPx = minuteToGridY(hour * 60, quietHours, pxPerHour);
              return (
                <View
                  key={hour}
                  style={[styles.gutterHourWrap, { top: topPx }]}
                >
                  <Text
                    style={[
                      styles.gutterHourText,
                      typography.tabularNumsStyle,
                      {
                        fontFamily: typography.uiFont,
                        color: tokens.textMuted,
                      },
                    ]}
                  >
                    {formatMinutes(hour * 60)}
                  </Text>
                </View>
              );
            })}

            {!quietHours.collapsed && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Collapse quiet hours"
                onPress={onToggleQuietHours}
                style={[
                  styles.collapseBtn,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    top: 4,
                    backgroundColor: tokens.goldSoft,
                    borderColor: tokens.borderHover,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.collapseBtnText,
                    { fontFamily: typography.uiFont, color: tokens.gold },
                  ]}
                >
                  ✦ Fold
                </Text>
              </Pressable>
            )}

            {/* Current-Time Gutter Anchor ✦ */}
            {showNowInGutter && (
              <View
                pointerEvents="none"
                style={[
                  styles.nowGutterMarker,
                  { top: Math.max(0, nowTopPx - 9) },
                ]}
              >
                <Text
                  style={[
                    styles.nowGutterSparkle,
                    { color: tokens.gold },
                  ]}
                >
                  ✦
                </Text>
              </View>
            )}
          </View>

          {/* Day Columns */}
          <View style={[styles.columnsArea, { height: totalGridPx }]}>
            {/* Quiet Hours Seam (when collapsed) */}
            {quietHours.collapsed && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Expand quiet hours: ${quietHours.label}`}
                onPress={onToggleQuietHours}
                style={({ pressed }) => [
                  styles.quietSeam,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    top: seamTopPx,
                    height: quietHours.seamPx,
                    backgroundColor: isDark
                      ? 'rgba(11, 12, 26, 0.85)'
                      : 'rgba(239, 237, 230, 0.9)',
                    borderBottomColor: tokens.borderHover,
                  },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <View
                  style={[
                    styles.quietSeamPill,
                    {
                      backgroundColor: tokens.goldSoft,
                      borderColor: tokens.borderHover,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quietSeamText,
                      typography.tabularNumsStyle,
                      { fontFamily: typography.uiFont, color: tokens.gold },
                    ]}
                  >
                    {quietHours.label}
                    {totalHiddenQuietCount > 0
                      ? ` · ${totalHiddenQuietCount} early`
                      : ''}
                  </Text>
                </View>
              </Pressable>
            )}

            {days.map((day, colIdx) => {
              const isToday = day.date === todayDateStr;
              const isDropActive = dragPreview?.dateStr === day.date;

              return (
                <div
                  key={day.date}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const startMin = computeDropMinute(e);
                    if (
                      !dragPreview ||
                      dragPreview.dateStr !== day.date ||
                      dragPreview.startMin !== startMin
                    ) {
                      setDragPreview({ dateStr: day.date, startMin });
                    }
                  }}
                  onDragLeave={(e) => {
                    if (
                      e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      return;
                    }
                    if (dragPreview?.dateStr === day.date) {
                      setDragPreview(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const itemId =
                      e.dataTransfer.getData('application/x-tokizora-item-id') ||
                      e.dataTransfer.getData('text/plain');
                    const startMin = computeDropMinute(e);
                    setDragPreview(null);
                    if (itemId) {
                      onDropScheduleItem(itemId, day.date, startMin);
                    }
                  }}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'relative',
                    flex: 1,
                    minWidth: 0,
                    height: totalGridPx,
                    borderRight:
                      colIdx < days.length - 1
                        ? `1px solid ${tokens.border}`
                        : 'none',
                    backgroundColor: isToday
                      ? isDark
                        ? 'rgba(232, 200, 122, 0.025)'
                        : 'rgba(181, 139, 46, 0.035)'
                      : 'transparent',
                  }}
                >
                  {/* Hourly Hairlines & Clickable Slots */}
                  {visibleHours.map((hour) => {
                    const topPx = minuteToGridY(
                      hour * 60,
                      quietHours,
                      pxPerHour,
                    );
                    const nextTopPx = minuteToGridY(
                      (hour + 1) * 60,
                      quietHours,
                      pxPerHour,
                    );
                    const slotHeight = Math.max(0, nextTopPx - topPx);

                    return (
                      <Pressable
                        key={hour}
                        accessibilityRole="button"
                        accessibilityLabel={`Create item on ${day.date} at ${formatMinutes(hour * 60)}`}
                        onPress={() => onEmptySlotClick(day.date, hour * 60)}
                        style={[
                          styles.hourSlot,
                          webViewStyle({ cursor: 'pointer' }),
                          {
                            top: topPx,
                            height: slotHeight,
                            borderTopColor: tokens.gridLine,
                          },
                        ]}
                      >
                        <View
                          pointerEvents="none"
                          style={[
                            styles.halfHourLine,
                            { borderTopColor: tokens.gridHalfLine },
                          ]}
                        />
                      </Pressable>
                    );
                  })}

                  {/* Drag-and-Drop Gold Target Preview */}
                  {isDropActive && dragPreview && (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.dropHighlight,
                        webViewStyle({ borderStyle: 'dashed' }),
                        {
                          top: minuteToGridY(
                            dragPreview.startMin,
                            quietHours,
                            pxPerHour,
                          ),
                          height: pxPerHour,
                          backgroundColor: tokens.goldSoft,
                          borderColor: tokens.gold,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dropHighlightText,
                          typography.tabularNumsStyle,
                          { fontFamily: typography.uiFont, color: tokens.gold },
                        ]}
                      >
                        Drop at {formatMinutes(dragPreview.startMin)}
                      </Text>
                    </View>
                  )}

                  {/* Projected Timed Events & Tasks (with Buffer Wings) */}
                  {day.timedItems.map((projected) => (
                    <EventCard
                      key={projected.occurrenceId}
                      projected={projected}
                      isSelected={selectedItemId === projected.item.id}
                      onPress={onSelectItem}
                      onNudge={onNudgeItem}
                      onToggleComplete={onToggleComplete}
                    />
                  ))}

                  {/* Gold 1.5px Current-Time Horizon */}
                  {isToday && (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.nowLine,
                        webViewStyle({
                          boxShadow: `0 0 8px ${tokens.gold}`,
                        }),
                        {
                          top: nowTopPx,
                          backgroundColor: tokens.gold,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.nowDot,
                          { backgroundColor: tokens.gold },
                        ]}
                      />
                    </View>
                  )}
                </div>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  stickyHeader: {
    borderBottomWidth: 1,
    zIndex: 20,
  },
  dayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  gutterHeaderCell: {
    width: 64,
    borderRightWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
  tzBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  dayHeadersColumns: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  dayHeaderCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  weekdayText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  dayNumberBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  dayNumberText: {
    fontSize: 14,
  },
  ribbonRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    paddingVertical: 5,
  },
  gutterRibbonSpacer: {
    width: 64,
    borderRightWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gutterMiniLabel: {
    fontSize: 9.5,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  ribbonColumns: {
    flex: 1,
    paddingHorizontal: 2,
  },
  allDayRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    paddingVertical: 4,
  },
  allDayColumns: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  allDayCell: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    paddingHorizontal: 4,
  },
  allDayPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderLeftWidth: 3,
  },
  allDayText: {
    fontSize: 11,
    fontWeight: '500',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 96,
  },
  gridBody: {
    flexDirection: 'row',
    position: 'relative',
  },
  gutterColumn: {
    width: 64,
    position: 'relative',
    borderRightWidth: 1,
  },
  gutterHourWrap: {
    position: 'absolute',
    left: 0,
    right: 8,
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  gutterHourText: {
    fontSize: 11,
    fontWeight: '500',
  },
  collapseBtn: {
    position: 'absolute',
    left: 6,
    right: 6,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
  },
  collapseBtnText: {
    fontSize: 10,
    fontWeight: '600',
  },
  nowGutterMarker: {
    position: 'absolute',
    right: 6,
    height: 18,
    justifyContent: 'center',
  },
  nowGutterSparkle: {
    fontSize: 13,
    fontWeight: '700',
  },
  columnsArea: {
    flex: 1,
    flexDirection: 'row',
    position: 'relative',
    minWidth: 0,
  },
  quietSeam: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 18,
    borderBottomWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quietSeamPill: {
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  quietSeamText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  hourSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: 1,
  },
  halfHourLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    borderTopWidth: 1,
  },
  dropHighlight: {
    position: 'absolute',
    left: 4,
    right: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    padding: 8,
    zIndex: 30,
  },
  dropHighlightText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  nowLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1.5,
    zIndex: 28,
  },
  nowDot: {
    position: 'absolute',
    left: -3.5,
    top: -3,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});
