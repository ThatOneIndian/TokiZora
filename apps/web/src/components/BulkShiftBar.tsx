import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActiveToast } from '../hooks/useTokizoraEngine';
import { useTheme } from '../theme/ThemeContext';
import { UndoToast } from './UndoToast';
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

      {/* Running Late Bulk Shift Bar */}
      <View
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
          {SHIFT_DELTAS.map((delta) => (
            <Pressable
              key={delta}
              accessibilityRole="button"
              accessibilityLabel={`Shift remaining today by plus ${delta} minutes`}
              onPress={() => onBulkShift(delta)}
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
        </View>
      </View>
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
  shiftBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
