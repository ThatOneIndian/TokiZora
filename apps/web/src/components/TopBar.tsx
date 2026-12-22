import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { formatClock } from '../utils/clock';
import { shouldCollapseTopBar } from '../utils/sheetLayout';
import type { ViewMode } from '../bridge';
import { PREVIEW_TIMEZONES } from '../data/defaults';
import { useMenuKeys } from '../hooks/useMenuKeys';
import { useTheme } from '../theme/ThemeContext';
import {
  diffDateDays,
  formatDayDeltaBadge,
  formatMonthYear,
  getNowInTimeZone,
  getTimezoneOption,
  getUtcOffsetShort,
} from '../utils/dates';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { TokizoraIcon } from './TokizoraIcon';

export interface TopBarProps {
  anchorDate: string;
  viewMode: ViewMode;
  viewTz: string;
  secondaryTimeZones: string[];
  tbdDrawerOpen: boolean;
  unscheduledCount: number;
  canUndo: boolean;
  canRedo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onSelectViewMode: (mode: ViewMode) => void;
  onSelectViewTz: (tz: string) => void;
  onToggleSecondaryTz: (tz: string) => void;
  onSwapPrimaryWithSecondary: (tz: string) => void;
  onOpenQuickAdd: () => void;
  onOpenSearch: () => void;
  onOpenFindTime: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleTbdDrawer: () => void;
  onToggleTheme: () => void;
  onOpenImport: () => void;
  onOpenCalendars: () => void;
  onOpenSettings: () => void;
  /** Given only while the Insights switch is on. */
  onOpenInsights?: () => void;
  importing?: boolean;
  /** Sits in the free space of the first row. */
  countdown?: React.ReactNode;
}

const VIEW_MODES: { mode: ViewMode; label: string }[] = [
  { mode: 'day', label: 'Day' },
  { mode: 'week', label: 'Week' },
  { mode: 'month', label: 'Month' },
  { mode: 'year', label: 'Year' },
];

const TZ_MENU_WIDTH = 332;
const TZ_MENU_EDGE_GAP = 12;

/**
 * Keeps the timezone menu inside the viewport. It prefers to line its right
 * edge up with the control, then shifts right if that would push it past the
 * left edge of the window (and left if it would pass the right edge).
 */
export function tzDropdownPosition(
  anchor: { x: number; width: number } | null,
  menuWidth: number,
  viewportWidth: number,
): { left: number; right: 'auto'; width: number } | { width: number } {
  if (!anchor) return { width: menuWidth };
  const preferredLeft = anchor.width - menuWidth;
  const minLeft = TZ_MENU_EDGE_GAP - anchor.x;
  const maxLeft = viewportWidth - TZ_MENU_EDGE_GAP - menuWidth - anchor.x;
  const left = Math.min(Math.max(preferredLeft, minLeft), Math.max(minLeft, maxLeft));
  return { left, right: 'auto', width: menuWidth };
}

export function TopBar({
  anchorDate,
  viewMode,
  viewTz,
  secondaryTimeZones,
  tbdDrawerOpen,
  unscheduledCount,
  canUndo,
  canRedo,
  pendingSyncCount,
  nextSyncDeadlineMs,
  onPrev,
  onNext,
  onToday,
  onSelectViewMode,
  onSelectViewTz,
  onToggleSecondaryTz,
  onSwapPrimaryWithSecondary,
  onOpenQuickAdd,
  onOpenSearch,
  onOpenFindTime,
  onUndo,
  onRedo,
  onToggleTbdDrawer,
  onToggleTheme,
  onOpenImport,
  onOpenCalendars,
  onOpenSettings,
  onOpenInsights,
  importing = false,
  countdown,
}: TopBarProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const [tzMenuOpen, setTzMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const { width: viewportWidth } = useWindowDimensions();
  useMenuKeys(tzMenuOpen, 'tz-menu', () => setTzMenuOpen(false));
  useMenuKeys(moreOpen, 'topbar-more-menu', () => setMoreOpen(false));
  const compact = shouldCollapseTopBar(viewportWidth);
  const tzAnchorRef = useRef<View>(null);
  const [tzAnchorBox, setTzAnchorBox] = useState<{ x: number; width: number } | null>(null);
  const tzMenuWidth = Math.min(TZ_MENU_WIDTH, viewportWidth - 2 * TZ_MENU_EDGE_GAP);

  // The menu is right-aligned to the timezone control, which is narrow when
  // no companion zone is pinned. Measure where the control sits so the menu
  // can be nudged back inside the viewport instead of spilling off the left.
  useLayoutEffect(() => {
    if (!tzMenuOpen) return;
    tzAnchorRef.current?.measureInWindow((x, _y, width) => {
      setTzAnchorBox({ x, width });
    });
  }, [tzMenuOpen, viewportWidth, compact, secondaryTimeZones.length]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (pendingSyncCount === 0 || nextSyncDeadlineMs === null) {
      return;
    }
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => clearInterval(id);
  }, [pendingSyncCount, nextSyncDeadlineMs]);

  const activeTzOpt = getTimezoneOption(viewTz);
  const remainingSec =
    pendingSyncCount > 0 && nextSyncDeadlineMs !== null
      ? Math.max(0, (nextSyncDeadlineMs - nowMs) / 1000)
      : 0;

  const closeAndRun = (fn: () => void): void => {
    setMoreOpen(false);
    fn();
  };
  const runSecondary = compact ? closeAndRun : (fn: () => void): void => fn();

  const secondaryActions = (
    <>
        {compact && canRedo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Redo"
            onPress={() => runSecondary(onRedo)}
            style={({ pressed }) => [
              styles.pillButton,
              styles.buttonCompact,
              webViewStyle({ cursor: 'pointer' }),
              { backgroundColor: tokens.surface, borderColor: tokens.border },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={[styles.pillLabel, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>↷ Redo</Text>
          </Pressable>
        ) : null}
        {/* Import .ics */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Import .ics calendar file"
          aria-busy={importing}
          onPress={() => runSecondary(onOpenImport)}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            { backgroundColor: tokens.surface, borderColor: tokens.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            {importing ? 'Importing…' : 'Import .ics'}
          </Text>
        </Pressable>

        {/* Find a time */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Find a time"
          onPress={() => runSecondary(onOpenFindTime)}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            { backgroundColor: tokens.surface, borderColor: tokens.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            Find a time
          </Text>
        </Pressable>

        {/* Calendars / Layers */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open calendars and layers"
          onPress={() => runSecondary(onOpenCalendars)}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            { backgroundColor: tokens.surface, borderColor: tokens.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            Calendars
          </Text>
        </Pressable>

        {onOpenInsights ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open insights"
            onPress={() => runSecondary(onOpenInsights)}
            style={({ pressed }) => [
              styles.pillButton,
              compact && styles.buttonCompact,
              webViewStyle({ cursor: 'pointer' }),
              { backgroundColor: tokens.surface, borderColor: tokens.border },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={[styles.pillLabel, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>Insights</Text>
          </Pressable>
        ) : null}

        {/* Settings */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open settings"
          onPress={() => runSecondary(onOpenSettings)}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            { backgroundColor: tokens.surface, borderColor: tokens.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            {compact ? '⚙ Settings' : '⚙'}
          </Text>
        </Pressable>

        {/* Theme Toggle */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle Yozora / Asazora theme"
          onPress={() => runSecondary(onToggleTheme)}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
            },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            {isDark ? '☾ Yozora' : '☀ Asazora'}
          </Text>
        </Pressable>
    </>
  );

  const timeZones = (
        <View ref={tzAnchorRef} style={styles.tzAnchor}>
          <View style={styles.tzControlGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Select primary and companion timezones"
              onPress={() => setTzMenuOpen((prev) => !prev)}
              style={({ pressed }) => [
                styles.pillButton,
            compact && styles.buttonCompact,
                webViewStyle({ cursor: 'pointer' }),
                {
                  backgroundColor: tzMenuOpen ? tokens.goldSoft : tokens.surface,
                  borderColor: tzMenuOpen ? tokens.gold : tokens.border,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={[styles.tzGlobe, { color: tokens.tealText }]}>◎</Text>
              <Text
                style={[
                  styles.pillLabel,
                  { fontFamily: typography.uiFont, color: tokens.textPrimary },
                ]}
              >
                {activeTzOpt.shortLabel}
              </Text>
              {secondaryTimeZones.length > 0 && !compact && (
                <View style={styles.tzCompanionBadges}>
                  {secondaryTimeZones.map((secTz) => (
                    <View
                      key={secTz}
                      style={[
                        styles.tzCompanionChip,
                        {
                          backgroundColor: tokens.tealSoft,
                          borderColor: tokens.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tzCompanionChipText,
                          { fontFamily: typography.uiFont, color: tokens.tealText },
                        ]}
                      >
                        +{getTimezoneOption(secTz).shortLabel}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              <Text style={[styles.caret, { color: tokens.textTertiary }]}>▾</Text>
            </Pressable>

            {secondaryTimeZones.length > 0 && !compact && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Swap primary timezone with ${getTimezoneOption(secondaryTimeZones[0]).label}`}
                onPress={() => onSwapPrimaryWithSecondary(secondaryTimeZones[0])}
                style={({ pressed }) => [
                  styles.tzSwapButton,
                  webViewStyle({ cursor: 'pointer' }),
                  {
                    backgroundColor: tokens.surface,
                    borderColor: tokens.border,
                  },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text
                  style={[
                    styles.tzSwapText,
                    { fontFamily: typography.uiFont, color: tokens.goldText },
                  ]}
                >
                  ⇄
                </Text>
              </Pressable>
            )}
          </View>

          {tzMenuOpen && (
            <View
              testID="tz-menu"
              style={[
                styles.tzDropdown,
                tzDropdownPosition(tzAnchorBox, tzMenuWidth, viewportWidth),
                glassBlurStyle(),
                webViewStyle({
                  boxShadow: isDark
                    ? '0 16px 36px rgba(0, 0, 0, 0.55)'
                    : '0 12px 28px rgba(20, 22, 43, 0.14)',
                }),
                {
                  backgroundColor: tokens.glassStrong,
                  borderColor: tokens.borderHover,
                },
              ]}
            >
              <View style={styles.tzMenuHeaderRow}>
                <Text
                  style={[
                    styles.tzMenuHeading,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  CALENDAR TIMEZONES
                </Text>
                <Text
                  style={[
                    styles.tzMenuHint,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  Click to view · Pin alongside
                </Text>
              </View>

              {(() => {
                const primaryNow = getNowInTimeZone(viewTz);
                return PREVIEW_TIMEZONES.map((tz) => {
                  const opt = getTimezoneOption(tz);
                  const isPrimary = tz === viewTz;
                  const isPinned = secondaryTimeZones.includes(tz);
                  const tzNow = getNowInTimeZone(tz);
                  const dayDelta = diffDateDays(
                    primaryNow.dateStr,
                    tzNow.dateStr,
                  );
                  const dayDeltaBadge = formatDayDeltaBadge(dayDelta);
                  const utcOff = getUtcOffsetShort(tz);

                  return (
                    <View
                      key={tz}
                      style={[
                        styles.tzMenuRow,
                        isPrimary && { backgroundColor: tokens.goldSoft },
                        isPinned && !isPrimary && { backgroundColor: tokens.tealSoft },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Set ${opt.label} as primary calendar timezone`}
                        onPress={() => {
                          onSelectViewTz(tz);
                          setTzMenuOpen(false);
                        }}
                        style={[
                          styles.tzMenuMainBtn,
                          webViewStyle({ cursor: 'pointer' }),
                        ]}
                      >
                        <View style={styles.tzMenuTitleCol}>
                          <View style={styles.tzMenuNameLine}>
                            <Text
                              style={[
                                styles.tzMenuLabel,
                                {
                                  fontFamily: typography.uiFont,
                                  color: isPrimary
                                    ? tokens.goldText
                                    : isPinned
                                      ? tokens.tealText
                                      : tokens.textPrimary,
                                  fontWeight: isPrimary || isPinned ? '600' : '500',
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                            <Text
                              style={[
                                styles.tzOffsetTag,
                                typography.tabularNumsStyle,
                                {
                                  fontFamily: typography.uiFont,
                                  color: tokens.textTertiary,
                                },
                              ]}
                            >
                              UTC{utcOff}
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.tzMenuSub,
                              typography.tabularNumsStyle,
                              {
                                fontFamily: typography.uiFont,
                                color: tokens.textSecondary,
                              },
                            ]}
                          >
                            {formatClock(tzNow.minuteOfDay)}
                            {dayDeltaBadge ? ` (${dayDeltaBadge})` : ''} · {tz}
                          </Text>
                        </View>
                      </Pressable>

                      {isPrimary ? (
                        <View
                          style={[
                            styles.tzRolePill,
                            {
                              backgroundColor: tokens.surface,
                              borderColor: tokens.gold,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tzRolePillText,
                              { fontFamily: typography.uiFont, color: tokens.goldText },
                            ]}
                          >
                            Primary
                          </Text>
                        </View>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            isPinned
                              ? `Unpin ${opt.label} from grid`
                              : `Pin ${opt.label} alongside grid`
                          }
                          onPress={() => onToggleSecondaryTz(tz)}
                          style={({ pressed }) => [
                            styles.tzPinBtn,
                            webViewStyle({ cursor: 'pointer' }),
                            {
                              backgroundColor: isPinned
                                ? tokens.teal
                                : tokens.surface,
                              borderColor: isPinned
                                ? tokens.teal
                                : tokens.border,
                            },
                            pressed && { opacity: 0.75 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tzPinBtnText,
                              {
                                fontFamily: typography.uiFont,
                                color: isPinned
                                  ? '#0B0C1A'
                                  : tokens.textSecondary,
                              },
                            ]}
                          >
                            {isPinned ? '✓ Alongside' : '+ Alongside'}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                });
              })()}
            </View>
          )}
        </View>
  );

  const syncStatus = (
        <View
          style={[
            styles.syncPill,
            {
              backgroundColor:
                pendingSyncCount > 0 ? tokens.goldSoft : tokens.surface,
              borderColor:
                pendingSyncCount > 0 ? tokens.gold : tokens.border,
            },
          ]}
        >
          <View
            style={[
              styles.syncDot,
              {
                backgroundColor:
                  pendingSyncCount > 0 ? tokens.gold : tokens.teal,
              },
            ]}
          />
          <Text
            style={[
              styles.syncText,
              typography.tabularNumsStyle,
              {
                fontFamily: typography.uiFont,
                color:
                  pendingSyncCount > 0 ? tokens.goldText : tokens.textSecondary,
              },
            ]}
          >
            {pendingSyncCount > 0
              ? `Syncing · ${remainingSec.toFixed(1)}s`
              : 'Local-first · Ready'}
          </Text>
        </View>
  );

  const moreActions = (
          <View style={styles.moreAnchor}>
            <Pressable
              testID="topbar-more"
              accessibilityRole="button"
              accessibilityLabel="More actions"
              aria-expanded={moreOpen} aria-busy={importing}
              onPress={() => setMoreOpen((prev) => !prev)}
              style={({ pressed }) => [
                styles.pillButton,
            compact && styles.buttonCompact,
                webViewStyle({ cursor: 'pointer' }),
                {
                  backgroundColor: moreOpen ? tokens.goldSoft : tokens.surface,
                  borderColor: moreOpen ? tokens.gold : tokens.border,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text
                style={[
                  styles.pillLabel,
                  { fontFamily: typography.uiFont, color: tokens.textPrimary },
                ]}
              >
                {importing ? '…' : '⋯'}
              </Text>
            </Pressable>
            {moreOpen && (
              <View
                testID="topbar-more-menu"
                accessibilityRole="menu"
                style={[
                  styles.moreMenu,
                  {
                    backgroundColor: tokens.glassStrong,
                    borderColor: tokens.borderHover,
                  },
                  webViewStyle({ boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)' }),
                ]}
              >
                {syncStatus}
                {secondaryActions}
              </View>
            )}
          </View>
  );

  return (
    <View
      testID="topbar"
      style={[
        styles.bar,
        compact && styles.barCompact,
        glassBlurStyle(),
        webViewStyle({ position: 'sticky' }),
        {
          backgroundColor: tokens.glassStrong,
          borderBottomColor: tokens.border,
          zIndex: 40,
        },
      ]}
    >
      {/* Left: Brand mark, editorial Month/Year hero, date navigation */}
      <View style={[styles.leftCluster, compact && styles.clusterCompact, compact && { zIndex: 2 }]}>
        <View style={styles.brandGroup}>
          <TokizoraIcon size={compact ? 26 : 30} />
          {compact ? null : <Text
            style={[
              styles.kanjiMark,
              webTextStyle({ userSelect: 'none' }),
              {
                fontFamily: typography.editorialFont,
                color: tokens.goldText,
              },
            ]}
          >
            時空
          </Text>}
        </View>

        {compact ? null : (
          <View style={[styles.divider, { backgroundColor: tokens.border }]} />
        )}

        <Text
          style={[
            styles.monthHero,
            compact && styles.monthHeroCompact,
            {
              fontFamily: typography.editorialFont,
              color: tokens.textPrimary,
            },
          ]}
        >
          {viewMode === 'year'
            ? anchorDate.slice(0, 4)
            : compact
              ? formatMonthYear(anchorDate).replace(/^(\w{3})\w*/, '$1')
              : formatMonthYear(anchorDate)}
        </Text>

        <View
          style={[
            styles.navPillGroup,
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous period"
            onPress={onPrev}
            style={({ pressed }) => [
              styles.navButton,
              webViewStyle({ cursor: 'pointer' }),
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={[styles.navSymbol, { color: tokens.textSecondary }]}>
              ‹
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to today"
            onPress={onToday}
            style={({ pressed }) => [
              styles.todayButton,
              webViewStyle({ cursor: 'pointer' }),
              {
                borderLeftColor: tokens.border,
                borderRightColor: tokens.border,
              },
              pressed && { opacity: 0.75 },
            ]}
          >
            <Text
              style={[
                styles.todayText,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              Today
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next period"
            onPress={onNext}
            style={({ pressed }) => [
              styles.navButton,
              webViewStyle({ cursor: 'pointer' }),
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={[styles.navSymbol, { color: tokens.textSecondary }]}>
              ›
            </Text>
          </Pressable>
        </View>
        {compact ? timeZones : null}
        {compact ? moreActions : null}
      </View>

      {compact ? null : <View style={styles.countdownSlot}>{countdown}</View>}

      {/* Right: View mode, TZ selector, Quick Add, Undo/Redo, Sync pill, TBD, Theme */}
      <View style={[styles.rightCluster, compact && styles.clusterCompact]}>
        {/* View Mode Segmented Switcher */}
        <View
          accessibilityRole="tablist"
          accessibilityLabel="Calendar view"
          style={[
            styles.segmentGroup,
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
            },
          ]}
        >
          {VIEW_MODES.map((item) => {
            const active = viewMode === item.mode;
            return (
              <Pressable
                key={item.mode}
                accessibilityRole="tab"
                accessibilityLabel={`${item.label} view`}
                aria-selected={active}
                onPress={() => onSelectViewMode(item.mode)}
                style={[
                  styles.segmentBtn,
                  compact && styles.segmentBtnCompact,
                  webViewStyle({ cursor: 'pointer' }),
                  active && {
                    backgroundColor: tokens.goldSoft,
                    borderColor: tokens.gold,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    {
                      fontFamily: typography.uiFont,
                      color: active ? tokens.goldText : tokens.textSecondary,
                      fontWeight: active ? '600' : '500',
                    },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {compact ? null : timeZones}

        {/* Search */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search"
          onPress={onOpenSearch}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            { backgroundColor: tokens.surface, borderColor: tokens.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
              compact && { fontSize: 20, lineHeight: 18 },
            ]}
          >
            {compact ? '⌕' : '⌕ Search'}
          </Text>
        </Pressable>

        {/* Quick Add Cmd+K */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quick Add"
          onPress={onOpenQuickAdd}
          style={({ pressed }) => [
            styles.quickAddButton,
            compact && styles.quickAddCompact,
            webViewStyle({ cursor: 'pointer' }),
            {
              backgroundColor: tokens.goldSoft,
              borderColor: tokens.gold,
            },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.quickAddLabel,
              { fontFamily: typography.uiFont, color: tokens.goldText },
            ]}
          >
            {compact ? '+' : '+ Quick Add'}
          </Text>
          {compact ? null : <View
            style={[
              styles.kbdBadge,
              {
                backgroundColor: tokens.surface,
                borderColor: tokens.borderHover,
              },
            ]}
          >
            <Text
              style={[
                styles.kbdText,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              ⌘K
            </Text>
          </View>}
        </Pressable>

        {/* Undo / Redo */}
        <View
          style={[
            styles.undoGroup,
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo"
            disabled={!canUndo}
            onPress={onUndo}
            style={[
              styles.iconButton,
              compact && styles.iconButtonCompact,
              webViewStyle({ cursor: canUndo ? 'pointer' : 'not-allowed' }),
              !canUndo && { opacity: 0.35 },
            ]}
          >
            <Text style={[styles.undoIcon, { color: tokens.textPrimary }]}>
              ↶
            </Text>
          </Pressable>
          {compact ? null : (
            <>
              <View
                style={[styles.miniDivider, { backgroundColor: tokens.border }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Redo"
                disabled={!canRedo}
                onPress={onRedo}
                style={[
                  styles.iconButton,
                  webViewStyle({ cursor: canRedo ? 'pointer' : 'not-allowed' }),
                  !canRedo && { opacity: 0.35 },
                ]}
              >
                <Text style={[styles.undoIcon, { color: tokens.textPrimary }]}>
                  ↷
                </Text>
              </Pressable>
            </>
          )}
        </View>

        {compact ? null : syncStatus}

        {/* TBD Drawer Toggle */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle TBD & Tasks drawer"
          onPress={onToggleTbdDrawer}
          style={({ pressed }) => [
            styles.pillButton,
            compact && styles.buttonCompact,
            webViewStyle({ cursor: 'pointer' }),
            {
              backgroundColor: tbdDrawerOpen ? tokens.tealSoft : tokens.surface,
              borderColor: tbdDrawerOpen ? tokens.teal : tokens.border,
            },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Text
            style={[
              styles.pillLabel,
              {
                fontFamily: typography.uiFont,
                color: tbdDrawerOpen ? tokens.tealText : tokens.textPrimary,
              },
            ]}
          >
            {compact ? 'TBD' : 'TBD & Tasks'}
          </Text>
          <View
            style={[
              styles.countBadge,
              {
                backgroundColor: tbdDrawerOpen
                  ? tokens.teal
                  : tokens.elevated,
              },
            ]}
          >
            <Text
              style={[
                styles.countBadgeText,
                typography.tabularNumsStyle,
                {
                  fontFamily: typography.uiFont,
                  color: tbdDrawerOpen
                    ? tokens.sky
                    : tokens.textSecondary,
                },
              ]}
            >
              {unscheduledCount}
            </Text>
          </View>
        </Pressable>

        {compact ? null : secondaryActions}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  moreAnchor: { position: 'relative' },
  moreMenu: {
    position: 'absolute',
    top: 40,
    right: 0,
    zIndex: 60,
    minWidth: 190,
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  bar: {
    top: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  countdownSlot: { flexGrow: 1, flexBasis: 0, minWidth: 0, alignItems: 'flex-end' },
  barCompact: { gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  clusterCompact: { width: '100%', justifyContent: 'space-between', gap: 3 },
  monthHeroCompact: { fontSize: 21 },
  segmentBtnCompact: { paddingHorizontal: 4, paddingVertical: 6 },
  buttonCompact: { paddingHorizontal: 8, gap: 4, minHeight: 34 },
  quickAddCompact: { minWidth: 34, paddingHorizontal: 6, minHeight: 34, justifyContent: 'center' },
  iconButtonCompact: { paddingHorizontal: 7, minHeight: 32 },
  leftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    maxWidth: '100%',
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  kanjiMark: {
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: 1,
  },
  divider: {
    width: 1,
    height: 22,
  },
  monthHero: {
    fontSize: 24,
    fontWeight: '500',
    letterSpacing: -0.3,
  },
  navPillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  navButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navSymbol: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 18,
  },
  todayButton: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  todayText: {
    fontSize: 12,
    fontWeight: '600',
  },
  rightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    maxWidth: '100%',
    gap: 8,
  },
  segmentGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  segmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentLabel: {
    fontSize: 12,
  },
  tzAnchor: {
    position: 'relative',
    zIndex: 50,
  },
  tzControlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tzCompanionBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  tzCompanionChip: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
  },
  tzCompanionChipText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  tzSwapButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tzSwapText: {
    fontSize: 13,
    fontWeight: '700',
  },
  tzGlobe: {
    fontSize: 12,
  },
  caret: {
    fontSize: 10,
  },
  tzDropdown: {
    position: 'absolute',
    top: 38,
    right: 0,
    width: TZ_MENU_WIDTH,
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
    gap: 4,
    zIndex: 60,
  },
  tzMenuHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tzMenuHeading: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  tzMenuHint: {
    fontSize: 10,
  },
  tzMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  tzMenuMainBtn: {
    flex: 1,
    minWidth: 0,
  },
  tzMenuTitleCol: {
    gap: 2,
  },
  tzMenuNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tzMenuLabel: {
    fontSize: 12.5,
  },
  tzOffsetTag: {
    fontSize: 10,
    fontWeight: '600',
  },
  tzMenuSub: {
    fontSize: 10.5,
  },
  tzRolePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  tzRolePillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  tzPinBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  tzPinBtnText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  quickAddButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  quickAddLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  kbdBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    borderWidth: 1,
  },
  kbdText: {
    fontSize: 10,
    fontWeight: '600',
  },
  undoGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  iconButton: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoIcon: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 18,
  },
  miniDivider: {
    width: 1,
    height: 16,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncText: {
    fontSize: 11,
    fontWeight: '500',
  },
  pillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  pillLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  countBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
