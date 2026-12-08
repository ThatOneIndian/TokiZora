import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ViewMode } from '../bridge';
import { PREVIEW_TIMEZONES } from '../data/seed';
import { useTheme } from '../theme/ThemeContext';
import {
  formatMinutes,
  formatMonthYear,
  getNowInTimeZone,
  getTimezoneOption,
} from '../utils/dates';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';
import { TokizoraIcon } from './TokizoraIcon';

export interface TopBarProps {
  anchorDate: string;
  viewMode: ViewMode;
  viewTz: string;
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
  onOpenQuickAdd: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleTbdDrawer: () => void;
  onToggleTheme: () => void;
  onResetDemo: () => void;
}

const VIEW_MODES: { mode: ViewMode; label: string }[] = [
  { mode: 'day', label: 'Day' },
  { mode: 'week', label: 'Week' },
  { mode: 'rolling4w', label: '4-Week' },
];

export function TopBar({
  anchorDate,
  viewMode,
  viewTz,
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
  onOpenQuickAdd,
  onUndo,
  onRedo,
  onToggleTbdDrawer,
  onToggleTheme,
  onResetDemo,
}: TopBarProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const [tzMenuOpen, setTzMenuOpen] = useState(false);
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

  return (
    <View
      style={[
        styles.bar,
        glassBlurStyle(16),
        webViewStyle({ position: 'sticky' }),
        {
          backgroundColor: tokens.glassStrong,
          borderBottomColor: tokens.border,
          zIndex: 40,
        },
      ]}
    >
      {/* Left: Brand mark, editorial Month/Year hero, date navigation */}
      <View style={styles.leftCluster}>
        <View style={styles.brandGroup}>
          <TokizoraIcon size={30} />
          <Text
            style={[
              styles.kanjiMark,
              webTextStyle({ userSelect: 'none' }),
              {
                fontFamily: typography.editorialFont,
                color: tokens.gold,
              },
            ]}
          >
            時空
          </Text>
        </View>

        <View
          style={[styles.divider, { backgroundColor: tokens.border }]}
        />

        <Text
          style={[
            styles.monthHero,
            {
              fontFamily: typography.editorialFont,
              color: tokens.textPrimary,
            },
          ]}
        >
          {formatMonthYear(anchorDate)}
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
                { fontFamily: typography.uiFont, color: tokens.gold },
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
      </View>

      {/* Right: View mode, TZ selector, Quick Add, Undo/Redo, Sync pill, TBD, Theme, Reset */}
      <View style={styles.rightCluster}>
        {/* View Mode Segmented Switcher */}
        <View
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
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onSelectViewMode(item.mode)}
                style={[
                  styles.segmentBtn,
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
                      color: active ? tokens.gold : tokens.textSecondary,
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

        {/* Time-Zone Preview Selector */}
        <View style={styles.tzAnchor}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select preview timezone"
            onPress={() => setTzMenuOpen((prev) => !prev)}
            style={({ pressed }) => [
              styles.pillButton,
              webViewStyle({ cursor: 'pointer' }),
              {
                backgroundColor: tzMenuOpen ? tokens.goldSoft : tokens.surface,
                borderColor: tzMenuOpen ? tokens.gold : tokens.border,
              },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={[styles.tzGlobe, { color: tokens.teal }]}>◎</Text>
            <Text
              style={[
                styles.pillLabel,
                { fontFamily: typography.uiFont, color: tokens.textPrimary },
              ]}
            >
              {activeTzOpt.label}
            </Text>
            <Text style={[styles.caret, { color: tokens.textMuted }]}>▾</Text>
          </Pressable>

          {tzMenuOpen && (
            <View
              style={[
                styles.tzDropdown,
                glassBlurStyle(16),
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
              <Text
                style={[
                  styles.tzMenuHeading,
                  { fontFamily: typography.uiFont, color: tokens.textMuted },
                ]}
              >
                PREVIEW TIMEZONE
              </Text>
              {PREVIEW_TIMEZONES.map((tz) => {
                const opt = getTimezoneOption(tz);
                const selected = tz === viewTz;
                const tzNow = getNowInTimeZone(tz);
                return (
                  <Pressable
                    key={tz}
                    accessibilityRole="button"
                    onPress={() => {
                      onSelectViewTz(tz);
                      setTzMenuOpen(false);
                    }}
                    style={[
                      styles.tzMenuItem,
                      webViewStyle({ cursor: 'pointer' }),
                      selected && { backgroundColor: tokens.goldSoft },
                    ]}
                  >
                    <View>
                      <Text
                        style={[
                          styles.tzMenuLabel,
                          {
                            fontFamily: typography.uiFont,
                            color: selected ? tokens.gold : tokens.textPrimary,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                      <Text
                        style={[
                          styles.tzMenuSub,
                          { fontFamily: typography.uiFont, color: tokens.textMuted },
                        ]}
                      >
                        {tz}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.tzNowText,
                        typography.tabularNumsStyle,
                        {
                          fontFamily: typography.uiFont,
                          color: selected ? tokens.gold : tokens.textSecondary,
                        },
                      ]}
                    >
                      {formatMinutes(tzNow.minuteOfDay)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Quick Add Cmd+K */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quick Add"
          onPress={onOpenQuickAdd}
          style={({ pressed }) => [
            styles.quickAddButton,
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
              { fontFamily: typography.uiFont, color: tokens.gold },
            ]}
          >
            + Quick Add
          </Text>
          <View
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
                { fontFamily: typography.uiFont, color: tokens.gold },
              ]}
            >
              ⌘K
            </Text>
          </View>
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
              webViewStyle({ cursor: canUndo ? 'pointer' : 'not-allowed' }),
              !canUndo && { opacity: 0.35 },
            ]}
          >
            <Text style={[styles.undoIcon, { color: tokens.textPrimary }]}>
              ↶
            </Text>
          </Pressable>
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
        </View>

        {/* Sync Status Pill */}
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
                  pendingSyncCount > 0 ? tokens.gold : tokens.textSecondary,
              },
            ]}
          >
            {pendingSyncCount > 0
              ? `Syncing · ${remainingSec.toFixed(1)}s`
              : 'Local-first · Ready'}
          </Text>
        </View>

        {/* TBD Drawer Toggle */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle TBD & Tasks drawer"
          onPress={onToggleTbdDrawer}
          style={({ pressed }) => [
            styles.pillButton,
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
                color: tbdDrawerOpen ? tokens.teal : tokens.textPrimary,
              },
            ]}
          >
            TBD & Tasks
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

        {/* Theme Toggle */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle Yozora / Asazora theme"
          onPress={onToggleTheme}
          style={({ pressed }) => [
            styles.pillButton,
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

        {/* Reset Demo */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reset demo data"
          onPress={onResetDemo}
          style={({ pressed }) => [
            styles.resetButton,
            webViewStyle({ cursor: 'pointer' }),
            { borderColor: tokens.border },
            pressed && { opacity: 0.7 },
          ]}
        >
          <Text
            style={[
              styles.resetLabel,
              { fontFamily: typography.uiFont, color: tokens.textMuted },
            ]}
          >
            Reset Demo
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
  leftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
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
    width: 248,
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
    gap: 4,
    zIndex: 60,
  },
  tzMenuHeading: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  tzMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  tzMenuLabel: {
    fontSize: 13,
  },
  tzMenuSub: {
    fontSize: 11,
  },
  tzNowText: {
    fontSize: 12,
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
  resetButton: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  resetLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
});
