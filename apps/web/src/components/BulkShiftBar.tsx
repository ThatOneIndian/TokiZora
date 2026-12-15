import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActiveToast } from '../hooks/useTokizoraEngine';
import { useTheme } from '../theme/ThemeContext';
import { UndoToast } from './UndoToast';
import { useEngine } from '../hooks/engineContext';
import { getNowInTimeZone } from '../utils/dates';
import { lateNote } from '../utils/runLate';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';

export interface BulkShiftBarProps {
  activeToast: ActiveToast | null;
  canUndo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  onBulkShift: (deltaMin: number) => void;
  onUndo: () => void;
  onDismissToast: () => void;
  /** The toast is shown inside the open sheet instead (sheets cover the dock). */
  hideToast?: boolean;
}

const LATE_DELTAS = [15, 30] as const;
const SHIFT_DELTAS = [15, 30, 60] as const;

export function BulkShiftBar({
  activeToast,
  canUndo,
  pendingSyncCount,
  nextSyncDeadlineMs,
  onBulkShift,
  onUndo,
  onDismissToast,
  hideToast = false,
}: BulkShiftBarProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const engine = useEngine();
  const [moveAll, setMoveAll] = useState(false);
  const today = getNowInTimeZone(engine.preferences.viewTz);
  const range = engine.projectedRange;
  const todayShown = !!range && range.startDate <= today.dateStr && today.dateStr <= range.endDate;
  const late = todayShown && !moveAll;

  const runLate = async (deltaMin: number): Promise<void> => {
    const now = getNowInTimeZone(engine.preferences.viewTz);
    const answer = await engine.ask({
      method: 'runLate',
      date: now.dateStr,
      afterMinute: now.minuteOfDay,
      deltaMin,
      viewTz: engine.preferences.viewTz,
    });
    if (!answer) {
      return;
    }
    const { title, detail } = lateNote(answer.summary);
    if (answer.result) {
      engine.showChange(answer.result, title, detail);
    } else {
      engine.showInfo(title, detail);
    }
  };

  const shadowCss = isDark
    ? '0 16px 40px rgba(0, 0, 0, 0.52)'
    : '0 12px 30px rgba(20, 22, 43, 0.14)';

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockContainer,
        webViewStyle({ position: 'fixed' }),
      ]}
    >
      {activeToast && !hideToast && (
        <UndoToast
          activeToast={activeToast}
          canUndo={canUndo}
          pendingSyncCount={pendingSyncCount}
          nextSyncDeadlineMs={nextSyncDeadlineMs}
          onUndo={onUndo}
          onDismissToast={onDismissToast}
        />
      )}

      {/* Running Late Bulk Shift Bar; a year has no day to shift. */}
      {engine.preferences.viewMode === 'year' ? null : <View
        style={[
          styles.lateBar,
          glassBlurStyle(),
          webViewStyle({ boxShadow: shadowCss }),
          {
            backgroundColor: tokens.glassStrong,
            borderColor: tokens.border,
          },
        ]}
      >
        <View style={styles.lateLabelRow}>
          <Text style={[styles.lateSparkle, { color: tokens.goldText }]}>✦</Text>
          <Text
            style={[
              styles.lateLabel,
              { fontFamily: typography.uiFont, color: tokens.textSecondary },
            ]}
          >
            Running Late
          </Text>
        </View>

        <View style={styles.shiftButtons}>
          {(late ? LATE_DELTAS : SHIFT_DELTAS).map((delta) => (
            <Pressable
              key={delta}
              accessibilityRole="button"
              accessibilityLabel={
                late
                  ? `${delta} minutes late: move what can move`
                  : `Shift remaining today by plus ${delta} minutes`
              }
              onPress={() => (late ? void runLate(delta) : onBulkShift(delta))}
              style={({ pressed }) => [
                styles.shiftBtn,
                webViewStyle({ cursor: 'pointer' }),
                {
                  backgroundColor: tokens.goldSoft,
                  borderColor: tokens.borderHover,
                },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text
                style={[
                  styles.shiftBtnText,
                  typography.tabularNumsStyle,
                  { fontFamily: typography.uiFont, color: tokens.goldText },
                ]}
              >
                +{delta}m
              </Text>
            </Pressable>
          ))}
          {todayShown ? (
            <Pressable
              testID="late-everything"
              accessibilityRole="button"
              accessibilityLabel={moveAll ? 'Back to moving what can move' : 'Move everything instead'}
              onPress={() => setMoveAll((prev) => !prev)}
              hitSlop={8}
              style={[styles.quietBtn, webViewStyle({ cursor: 'pointer' })]}
            >
              <Text style={[styles.quietText, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
                {moveAll ? 'Back' : 'Move everything'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  dockContainer: {
    bottom: 18,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingHorizontal: 16,
    zIndex: 45,
  },
  lateBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  lateLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  lateSparkle: {
    fontSize: 12,
  },
  lateLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  shiftButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shiftBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  quietBtn: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  quietText: {
    fontSize: 12,
    fontWeight: '600',
  },
  shiftBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
