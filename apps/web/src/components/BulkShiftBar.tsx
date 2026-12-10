import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActiveToast } from '../hooks/useTokizoraEngine';
import { useTheme } from '../theme/ThemeContext';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';

export interface BulkShiftBarProps {
  activeToast: ActiveToast | null;
  canUndo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  onBulkShift: (deltaMin: number) => void;
  onUndo: () => void;
  onDismissToast: () => void;
}

const SHIFT_DELTAS = [15, 30, 60] as const;
const SYNC_GRACE_WINDOW_MS = 5000;

export function BulkShiftBar({
  activeToast,
  canUndo,
  pendingSyncCount,
  nextSyncDeadlineMs,
  onBulkShift,
  onUndo,
  onDismissToast,
}: BulkShiftBarProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const effectiveDeadline =
    nextSyncDeadlineMs ?? activeToast?.deadlineMs ?? null;
  const isError = activeToast?.tone === 'error';
  const hasCountdown =
    !isError && pendingSyncCount > 0 && effectiveDeadline !== null;

  useEffect(() => {
    if (!hasCountdown) {
      return;
    }

    let rafId: number | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    if (typeof requestAnimationFrame === 'function') {
      const tick = (): void => {
        const current = Date.now();
        setNowMs(current);
        if (effectiveDeadline && current < effectiveDeadline + 120) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    } else {
      intervalId = setInterval(() => setNowMs(Date.now()), 50);
    }

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (intervalId !== null) {
        clearInterval(intervalId);
      }
    };
  }, [hasCountdown, effectiveDeadline]);

  const remainingMs =
    hasCountdown && effectiveDeadline !== null
      ? Math.max(0, effectiveDeadline - nowMs)
      : 0;
  const progressPct = hasCountdown
    ? Math.max(0, Math.min(100, (remainingMs / SYNC_GRACE_WINDOW_MS) * 100))
    : 0;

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
      {/* Glass Undo Toast + 5s Sync Grace Bar */}
      {activeToast && (
        <View
          accessibilityRole={isError ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={[
            styles.toastCard,
            glassBlurStyle(),
            webViewStyle({ boxShadow: shadowCss }),
            {
              backgroundColor: tokens.glassStrong,
              borderColor: isError ? tokens.coral : tokens.borderHover,
            },
          ]}
        >
          <View style={styles.toastContent}>
            <View style={styles.toastLeft}>
              <Text
                style={[
                  styles.toastSparkle,
                  { color: isError ? tokens.coralText : tokens.goldText },
                ]}
              >
                {isError ? '!' : '✦'}
              </Text>
              <View style={styles.toastTextWrap}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.toastTitle,
                    {
                      fontFamily: typography.uiFont,
                      color: isError ? tokens.coralText : tokens.textPrimary,
                    },
                  ]}
                >
                  {activeToast.undoLabel}
                </Text>
                <Text
                  numberOfLines={isError ? 3 : 1}
                  style={[
                    styles.toastSub,
                    typography.tabularNumsStyle,
                    {
                      fontFamily: typography.uiFont,
                      color: isError ? tokens.textSecondary : tokens.textTertiary,
                    },
                  ]}
                >
                  {isError
                    ? (activeToast.detail ?? 'Nothing was changed.')
                    : hasCountdown
                      ? `Sync grace window · ${(remainingMs / 1000).toFixed(1)}s`
                      : 'Local state updated'}
                </Text>
              </View>
            </View>

            <View style={styles.toastActions}>
              {canUndo && !isError && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Undo last action"
                  onPress={onUndo}
                  style={({ pressed }) => [
                    styles.undoBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    {
                      backgroundColor: tokens.goldSoft,
                      borderColor: tokens.gold,
                    },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Text
                    style={[
                      styles.undoBtnText,
                      { fontFamily: typography.uiFont, color: tokens.goldText },
                    ]}
                  >
                    Undo ⌘Z
                  </Text>
                </Pressable>
              )}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss notification"
                onPress={onDismissToast}
                style={[
                  styles.dismissBtn,
                  webViewStyle({ cursor: 'pointer' }),
                ]}
              >
                <Text style={[styles.dismissText, { color: tokens.textTertiary }]}>
                  ✕
                </Text>
              </Pressable>
            </View>
          </View>

          {hasCountdown && (
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: tokens.surface },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${progressPct}%` as const,
                    backgroundColor: tokens.gold,
                  },
                ]}
              />
            </View>
          )}
        </View>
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
  toastCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  toastContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toastLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    minWidth: 0,
  },
  toastSparkle: {
    fontSize: 13,
  },
  toastTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  toastTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  toastSub: {
    fontSize: 11,
  },
  toastActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  undoBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  undoBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  dismissBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  dismissText: {
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    height: 3,
    width: '100%',
  },
  progressFill: {
    height: '100%',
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
