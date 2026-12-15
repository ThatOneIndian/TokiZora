import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type {
  CalendarItem,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
  QuietHoursSummary,
  TimeAdjustment,
} from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { holidayLocalName, isBuiltInItem } from '../utils/builtInItems';
import { formatClock, formatClockShort } from '../utils/clock';
import {
  convertZonedHourToTimezone,
  dragSpan,
  formatDayDeltaShort,
  formatDayHeaderParts,
  formatDuration,
  getCompanionDayLabel,
  getNowInTimeZone,
  getTimezoneOption,
  getUtcOffsetShort,
  gridYToMinute,
  gridYToRawMinute,
  holdSpan,
  minuteToGridY,
} from '../utils/dates';
import { useGridDrag } from '../hooks/useGridDrag';
import { useSkyGround } from '../hooks/useSkyGround';
import {
  canResize,
  dragLabel,
  dragMove,
  dragResize,
  isUnchanged,
  type EventDrag,
} from '../utils/eventDrag';
import { planGridWidth } from '../utils/gridWidth';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { ContextRibbon } from './ContextRibbon';
import { DaySky } from './DaySky';
import { EventCard } from './EventCard';
import { SkyBandMarks } from './SkyBandMarks';

export interface TimeGridProps {
  projectedRange: ProjectedRange;
  secondaryTimeZones?: string[];
  pxPerHour: number;
  todayDateStr: string;
  nowMinuteOfDay: number;
  selectedItemId: string | null;
  onSelectDate: (dateStr: string) => void;
  onPromoteTimeZone?: (tz: string) => void;
  onToggleQuietHours: () => void;
  onSelectItem: (item: CalendarItem) => void;
  /** calendarId -> effective layer colour for all-day pills. */
  layerColors?: Record<string, string>;
  onNudgeItem: (projected: ProjectedTimedItem, deltaMin: number) => void;
  onToggleComplete: (projected: ProjectedTimedItem) => void;
  /** `durationMin` is set when the time was chosen by dragging. */
  onEmptySlotClick: (dateStr: string, startMin: number, durationMin?: number) => void;
  onDropScheduleItem: (itemId: string, dateStr: string, startMin: number) => void;
  /** An event was dragged to another time, or made longer or shorter. */
  onAdjustItem: (projected: ProjectedTimedItem, by: TimeAdjustment) => void;
}

interface DragSelection {
  dateStr: string;
  startMin: number;
  endMin: number;
}

interface DragPreviewState {
  dateStr: string;
  startMin: number;
}

/** Marks where a drag may start (react-native-web turns this into `data-empty-slot`). */
const EMPTY_SLOT = { dataSet: { emptySlot: 'true' } } as object;

const ALL_HOURS = Array.from({ length: 24 }, (_, i) => i);

/** The gold block that follows a drag. */
function TimeSelection({
  testID,
  topPx,
  bottomPx,
  label,
  title,
}: {
  testID: string;
  topPx: number;
  bottomPx: number;
  label: string;
  title?: string;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        styles.dragSelection,
        {
          top: topPx,
          height: Math.max(bottomPx - topPx, 16),
          backgroundColor: tokens.elevated,
          borderColor: tokens.gold,
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.dragSelectionText,
          typography.tabularNumsStyle,
          { fontFamily: typography.uiFont, color: tokens.goldText },
        ]}
      >
        {label}
      </Text>
      {title && bottomPx - topPx >= 32 ? (
        <Text
          numberOfLines={1}
          style={[
            styles.dragSelectionText,
            { fontFamily: typography.uiFont, color: tokens.textPrimary },
          ]}
        >
          {title}
        </Text>
      ) : null}
    </View>
  );
}

export function TimeGrid({
  projectedRange,
  secondaryTimeZones = [],
  pxPerHour,
  todayDateStr,
  nowMinuteOfDay,
  selectedItemId,
  onSelectDate,
  onPromoteTimeZone,
  onToggleQuietHours,
  onSelectItem,
  layerColors,
  onNudgeItem,
  onToggleComplete,
  onEmptySlotClick,
  onDropScheduleItem,
  onAdjustItem,
}: TimeGridProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const { enginePreferences, preferences } = useEngine();
  const { width: windowWidth } = useWindowDimensions();
  /** On a phone the date moves aside for the sun's times. */
  const dateAside = projectedRange.days.length === 1 && !!enginePreferences.skyCity && windowWidth < 600;
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const containerWidth = containerSize.width;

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

  const activeSecondaries = useMemo(
    () =>
      secondaryTimeZones.filter(
        (tz, idx, arr) =>
          tz !== projectedRange.viewTz && arr.indexOf(tz) === idx,
      ),
    [secondaryTimeZones, projectedRange.viewTz],
  );
  const gutterTimeZones = useMemo(
    () => [...activeSecondaries, projectedRange.viewTz],
    [activeSecondaries, projectedRange.viewTz],
  );
  const gutterColWidth = gutterTimeZones.length > 1 ? 58 : 64;
  const totalGutterWidth = gutterColWidth * gutterTimeZones.length;
  const referenceDateStr = days[0]?.date ?? todayDateStr;
  /** One sky for the whole grid: today's when it is shown, else the first day's. */
  const skyDate = days.find((d) => d.date === todayDateStr)?.date ?? referenceDateStr;
  // Narrow viewports: keep readable day columns and scroll horizontally instead of
  // squashing seven columns into unreadable slivers.
  const { minContentWidth, needsHorizontalScroll } = planGridWidth(
    containerWidth,
    totalGutterWidth,
    days.length,
  );

  const sky = useSkyGround(skyDate, quietHours, pxPerHour);
  const dynamicSky = preferences.theme === 'dynamic';

  const seamTopPx = minuteToGridY(quietHours.startMin, quietHours, pxPerHour);
  const nowTopPx = minuteToGridY(nowMinuteOfDay, quietHours, pxPerHour);
  const showNowInGutter = days.some((d) => d.date === todayDateStr);

  const createDrag = useGridDrag<DragSelection>(({ dateStr, startMin, endMin }) =>
    onEmptySlotClick(dateStr, startMin, endMin - startMin),
  );
  const eventDrag = useGridDrag<EventDrag & { dragged: boolean }>((drop) => {
    if (!isUnchanged(drop)) {
      onAdjustItem(drop.projected, drop.by);
    } else if (!drop.dragged) {
      onSelectItem(drop.projected.item); // A long press that went nowhere.
    }
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, day: ProjectedDay): void => {
    const column = e.currentTarget;
    const target = e.target as HTMLElement;
    const minuteAt = (y: number): number =>
      gridYToRawMinute(y - column.getBoundingClientRect().top, quietHours, pxPerHour);
    const pressed = minuteAt(e.clientY);

    const card = target.closest<HTMLElement>('[data-event-card]');
    if (!card) {
      if (target.closest('[data-empty-slot]')) {
        createDrag.begin(e, ({ y, dragged }) => ({
          dateStr: day.date,
          ...(dragged
            ? dragSpan(pressed, minuteAt(y), quietHours)
            : holdSpan(pressed, quietHours)),
        }));
      }
      return;
    }
    const projected = day.timedItems.find((t) => t.occurrenceId === card.dataset.eventCard);
    if (!projected || projected.readOnly || projected.busyOnly) {
      return;
    }
    // A finger cannot hit the thin edge a mouse uses: the lower part of a tall enough card does.
    const box = card.getBoundingClientRect();
    const onEdge =
      e.pointerType === 'mouse'
        ? !!target.closest('[data-resize-edge]')
        : box.height >= 44 && e.clientY > box.bottom - Math.min(24, box.height / 3);
    if (onEdge && canResize(projected)) {
      const grab = pressed - projected.endMin;
      eventDrag.begin(e, ({ y, dragged }) => ({
        ...dragResize(projected, minuteAt(y) - grab, quietHours),
        dragged,
      }));
      return;
    }
    const grab = pressed - projected.startMin;
    const columns = Array.from(
      column.parentElement?.querySelectorAll<HTMLElement>(':scope > [data-day]') ?? [],
    );
    eventDrag.begin(
      e,
      ({ x, y, dragged }) => {
        const under = columns.find((c) => {
          const { left, right } = c.getBoundingClientRect();
          return x >= left && x < right;
        });
        const dateStr = under?.dataset.day ?? day.date;
        return { ...dragMove(projected, minuteAt(y) - grab, dateStr, quietHours), dragged };
      },
      true,
    );
  };

  const computeDropMinute = (e: React.DragEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = e.clientY - rect.top;
    return gridYToMinute(relY, quietHours, pxPerHour, 15);
  };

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
      {/* Sticky Day Header + Context Ribbons */}
      <View
        style={[
          styles.stickyHeader,
          glassBlurStyle(),
          {
            backgroundColor: tokens.glassStrong,
            borderBottomColor: tokens.border,
          },
        ]}
      >
        <View style={styles.dayHeaderRow}>
          <View
            style={[
              styles.gutterHeaderGroup,
              {
                width: totalGutterWidth,
                borderRightColor: tokens.border,
              },
            ]}
          >
            {gutterTimeZones.map((tz, tzIdx) => {
              const opt = getTimezoneOption(tz);
              const isPrimary = tz === projectedRange.viewTz;
              const utcOff = getUtcOffsetShort(tz);
              return (
                <Pressable
                  key={tz}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isPrimary
                      ? `Primary timezone ${opt.label}`
                      : `Switch primary calendar timezone to ${opt.label}`
                  }
                  disabled={isPrimary || !onPromoteTimeZone}
                  onPress={() => {
                    if (!isPrimary && onPromoteTimeZone) {
                      onPromoteTimeZone(tz);
                    }
                  }}
                  style={[
                    styles.gutterHeaderCell,
                    !isPrimary &&
                      onPromoteTimeZone &&
                      webViewStyle({ cursor: 'pointer' }),
                    {
                      width: gutterColWidth,
                      borderRightWidth:
                        tzIdx < gutterTimeZones.length - 1 ? 1 : 0,
                      borderRightColor: tokens.border,
                      backgroundColor: isPrimary
                        ? 'transparent'
                        : isDark
                          ? 'rgba(100, 210, 197, 0.04)'
                          : 'rgba(30, 143, 133, 0.04)',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tzBadgeText,
                      typography.tabularNumsStyle,
                      {
                        fontFamily: typography.uiFont,
                        color: isPrimary ? tokens.goldText : tokens.tealText,
                      },
                    ]}
                  >
                    {opt.shortLabel}
                  </Text>
                  <Text
                    style={[
                      styles.tzOffsetMini,
                      typography.tabularNumsStyle,
                      {
                        fontFamily: typography.uiFont,
                        color: tokens.textTertiary,
                      },
                    ]}
                  >
                    {utcOff}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.dayHeadersColumns}>
            {days.map((day, idx) => {
              const parts = formatDayHeaderParts(day.date);
              const isToday = day.date === todayDateStr;
              const companionDateText =
                activeSecondaries.length > 0
                  ? getCompanionDayLabel(
                      day.date,
                      projectedRange.viewTz,
                      activeSecondaries[0],
                    )
                  : null;
              return (
                <Pressable
                  key={day.date}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${day.date}`}
                  onPress={() => onSelectDate(day.date)}
                  style={[
                    styles.dayHeaderCell,
                    webViewStyle({ cursor: 'pointer' }),
                    dateAside && styles.dayHeaderAside,
                    idx < days.length - 1 && {
                      borderRightWidth: 1,
                      borderRightColor: tokens.border,
                    },
                  ]}
                >
                  <View style={styles.dayHeaderPrimaryLine}>
                    <Text
                      style={[
                        styles.weekdayText,
                        {
                          fontFamily: typography.uiFont,
                          color: isToday ? tokens.goldText : tokens.textTertiary,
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
                            color: isToday ? tokens.goldText : tokens.textPrimary,
                            fontWeight: isToday ? '700' : '500',
                          },
                        ]}
                      >
                        {parts.isFirstOfMonth
                          ? `${parts.monthShort} ${parts.dayNumber}`
                          : parts.dayNumber}
                      </Text>
                    </View>
                  </View>
                  {companionDateText && (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.companionDayText,
                        typography.tabularNumsStyle,
                        {
                          fontFamily: typography.uiFont,
                          color: tokens.tealText,
                        },
                      ]}
                    >
                      {companionDateText}
                    </Text>
                  )}
                </Pressable>
              );
            })}
            {days.length === 1 ? <DaySky date={days[0].date} /> : null}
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
                { width: totalGutterWidth, borderRightColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.gutterMiniLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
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
                { width: totalGutterWidth, borderRightColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.gutterMiniLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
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
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}${holidayLocalName(item) ? ` ${holidayLocalName(item)}` : ''}, all day${isBuiltInItem(item) ? ', read-only' : ''}`}
                      onPress={() => onSelectItem(item)}
                      style={[
                        styles.allDayPill,
                        webViewStyle({ cursor: 'pointer' }),
                        {
                          backgroundColor: tokens.blueSoft,
                          borderColor: tokens.border,
                          borderLeftColor:
                            layerColors?.[item.calendarId] ??
                            item.colorHex ??
                            tokens.blue,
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
                      {holidayLocalName(item) ? (
                        <Text
                          numberOfLines={1}
                          // @ts-expect-error `lang` is a DOM attribute react-native-web passes through.
                          lang="ja"
                          style={[
                            styles.allDayLocal,
                            { fontFamily: typography.uiFont, color: tokens.textSecondary },
                          ]}
                        >
                          {holidayLocalName(item)}
                        </Text>
                      ) : null}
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
          {/* Left Multi-Timezone Hour Gutter */}
          <View
            style={[
              styles.gutterGroup,
              {
                width: totalGutterWidth,
                height: totalGridPx,
                backgroundColor: tokens.sky,
                borderRightColor: tokens.border,
              },
            ]}
          >
            {gutterTimeZones.map((tz, tzIdx) => {
              const isPrimary = tz === projectedRange.viewTz;
              const companionNow = !isPrimary ? getNowInTimeZone(tz) : null;
              return (
                <View
                  key={tz}
                  style={[
                    styles.gutterColumn,
                    {
                      width: gutterColWidth,
                      height: totalGridPx,
                      borderRightWidth:
                        tzIdx < gutterTimeZones.length - 1 ? 1 : 0,
                      borderRightColor: tokens.border,
                      backgroundColor: isPrimary
                        ? tokens.sky
                        : isDark
                          ? 'rgba(100, 210, 197, 0.03)'
                          : 'rgba(30, 143, 133, 0.03)',
                    },
                  ]}
                >
                  {visibleHours.map((hour) => {
                    const topPx = minuteToGridY(
                      hour * 60,
                      quietHours,
                      pxPerHour,
                    );
                    const converted = isPrimary
                      ? {
                          timeLabel: formatClockShort(hour * 60),
                          minuteOfDay: hour * 60,
                          dayDelta: 0,
                          isMidnight: hour === 0,
                        }
                      : convertZonedHourToTimezone(
                          referenceDateStr,
                          hour,
                          projectedRange.viewTz,
                          tz,
                        );
                    const deltaShort = formatDayDeltaShort(converted.dayDelta);
                    const hourText = isPrimary
                      ? converted.timeLabel
                      : formatClockShort(converted.minuteOfDay);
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
                              color: isPrimary
                                ? tokens.textTertiary
                                : converted.isMidnight
                                  ? tokens.goldText
                                  : tokens.tealText,
                              fontWeight:
                                !isPrimary && converted.isMidnight
                                  ? '700'
                                  : '500',
                              opacity: isPrimary ? 1 : 0.85,
                            },
                          ]}
                        >
                          {hourText}
                        </Text>
                        {!isPrimary && deltaShort.length > 0 && (
                          <Text
                            style={[
                              styles.gutterDeltaText,
                              typography.tabularNumsStyle,
                              {
                                fontFamily: typography.uiFont,
                                color: converted.isMidnight
                                  ? tokens.goldText
                                  : tokens.textTertiary,
                              },
                            ]}
                          >
                            {deltaShort}d
                          </Text>
                        )}
                      </View>
                    );
                  })}

                  {isPrimary && !quietHours.collapsed && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Collapse quiet hours"
                      onPress={onToggleQuietHours}
                      style={[
                        styles.collapseBtn,
                        webViewStyle({ cursor: 'pointer' }),
                        {
                          top: 22, // sits between the 00:00 and 01:00 labels instead of covering 00:00
                          backgroundColor: tokens.goldSoft,
                          borderColor: tokens.borderHover,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.collapseBtnText,
                          { fontFamily: typography.uiFont, color: tokens.goldText },
                        ]}
                      >
                        ✦ Fold
                      </Text>
                    </Pressable>
                  )}

                  {/* Current-Time Gutter Anchor ✦ (primary) or live clock (companion) */}
                  {showNowInGutter && isPrimary && (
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
                          { color: tokens.goldText },
                        ]}
                      >
                        ✦
                      </Text>
                    </View>
                  )}
                  {showNowInGutter && !isPrimary && companionNow && (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.nowCompanionBadge,
                        {
                          top: Math.max(0, nowTopPx - 9),
                          // Opaque so the live clock never overprints the hour labels beneath it.
                          backgroundColor: isDark ? '#12302F' : '#DDF1EE',
                          borderColor: tokens.teal,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.nowCompanionText,
                          typography.tabularNumsStyle,
                          { fontFamily: typography.uiFont, color: tokens.tealText },
                        ]}
                      >
                        {formatClock(companionNow.minuteOfDay)}
                      </Text>
                    </View>
                  )}
                </View>
              );
            })}
            <SkyBandMarks
              date={skyDate}
              viewTz={projectedRange.viewTz}
              quietHours={quietHours}
              pxPerHour={pxPerHour}
            />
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
                    backgroundColor: dynamicSky
                      ? tokens.surface
                      : isDark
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
                      { fontFamily: typography.uiFont, color: tokens.goldText },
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
              const picked =
                createDrag.value?.dateStr === day.date ? createDrag.value : null;
              const landing =
                eventDrag.value?.dateStr === day.date ? eventDrag.value : null;
              const columnTint = isToday
                ? isDark
                  ? 'rgba(232, 200, 122, 0.025)'
                  : 'rgba(181, 139, 46, 0.035)'
                : 'transparent';

              return (
                <div
                  key={day.date}
                  data-day={day.date}
                  onPointerDown={(e) => handlePointerDown(e, day)}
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
                    backgroundColor: columnTint,
                    backgroundImage: sky ? `linear-gradient(${columnTint}, ${columnTint}), ${sky.gradient}` : undefined,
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
                        {...EMPTY_SLOT}
                        accessibilityRole="button"
                        accessibilityLabel={`Create item on ${day.date} at ${formatClock(hour * 60)}`}
                        onPress={() => onEmptySlotClick(day.date, hour * 60)}
                        style={[
                          styles.hourSlot,
                          webViewStyle({ cursor: 'pointer' }),
                          {
                            top: topPx,
                            height: slotHeight,
                            borderTopColor: sky ? sky.line(hour * 60) : tokens.gridLine,
                          },
                        ]}
                      >
                        <View
                          pointerEvents="none"
                          style={[
                            styles.halfHourLine,
                            { borderTopColor: sky ? sky.line(hour * 60 + 30, true) : tokens.gridHalfLine },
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
                          backgroundColor: dynamicSky ? tokens.elevated : tokens.goldSoft,
                          borderColor: tokens.gold,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dropHighlightText,
                          typography.tabularNumsStyle,
                          { fontFamily: typography.uiFont, color: tokens.goldText },
                        ]}
                      >
                        Drop at {formatClock(dragPreview.startMin)}
                      </Text>
                    </View>
                  )}

                  {/* Projected Timed Events & Tasks (with Buffer Wings) */}
                  {day.timedItems.map((projected) => (
                    <EventCard
                      key={projected.occurrenceId}
                      projected={projected}
                      secondaryTimeZones={activeSecondaries}
                      isSelected={selectedItemId === projected.item.id}
                      grounded={dynamicSky}
                      onPress={onSelectItem}
                      onNudge={onNudgeItem}
                      onToggleComplete={onToggleComplete}
                      isDragged={
                        eventDrag.value?.projected.occurrenceId === projected.occurrenceId
                      }
                    />
                  ))}

                  {/* Time being chosen for a new event */}
                  {picked && (
                    <TimeSelection
                      testID="drag-selection"
                      topPx={minuteToGridY(picked.startMin, quietHours, pxPerHour)}
                      bottomPx={minuteToGridY(picked.endMin, quietHours, pxPerHour)}
                      label={`${formatClock(picked.startMin)}–${formatClock(picked.endMin)} · ${formatDuration(picked.endMin - picked.startMin)}`}
                    />
                  )}

                  {/* Where the dragged event would land */}
                  {landing && (
                    <TimeSelection
                      testID="drag-landing"
                      topPx={minuteToGridY(landing.startMin, quietHours, pxPerHour)}
                      bottomPx={minuteToGridY(Math.min(landing.endMin, 1440), quietHours, pxPerHour)}
                      label={dragLabel(landing)}
                      title={landing.projected.item.title}
                    />
                  )}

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
  stickyHeader: {
    borderBottomWidth: 1,
    zIndex: 20,
  },
  dayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  gutterHeaderGroup: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRightWidth: 1,
  },
  gutterHeaderCell: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    gap: 1,
  },
  tzBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  tzOffsetMini: {
    fontSize: 9.5,
    fontWeight: '500',
  },
  dayHeadersColumns: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  dayHeaderCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  dayHeaderAside: { alignItems: 'flex-start', paddingLeft: 14 },
  dayHeaderPrimaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  companionDayText: {
    fontSize: 9.5,
    fontWeight: '600',
    letterSpacing: 0.2,
    opacity: 0.85,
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
  allDayLocal: {
    fontSize: 9.5,
    lineHeight: 12,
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
  gutterGroup: {
    flexDirection: 'row',
    position: 'relative',
    borderRightWidth: 1,
  },
  gutterColumn: {
    position: 'relative',
  },
  gutterHourWrap: {
    position: 'absolute',
    left: 0,
    right: 6,
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  gutterHourText: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  gutterDeltaText: {
    fontSize: 8.5,
    fontWeight: '600',
    lineHeight: 10,
  },
  nowCompanionBadge: {
    position: 'absolute',
    left: 3,
    right: 3,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 25,
  },
  nowCompanionText: {
    fontSize: 9.5,
    fontWeight: '700',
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
  dragSelection: {
    position: 'absolute',
    left: 4,
    right: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 8,
    opacity: 0.94,
    overflow: 'hidden',
    zIndex: 31,
  },
  dragSelectionText: {
    fontSize: 11.5,
    lineHeight: 13,
    fontWeight: '600',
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
