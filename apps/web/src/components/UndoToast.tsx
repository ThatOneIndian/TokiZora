import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActiveToast } from '../hooks/useTokizoraEngine';
import { useTheme } from '../theme/ThemeContext';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';

export interface UndoToastProps {
  activeToast: ActiveToast;
  canUndo: boolean;
  pendingSyncCount: number;
  nextSyncDeadlineMs: number | null;
  onUndo: () => void;
  onDismissToast: () => void;
}

export const SYNC_GRACE_WINDOW_MS = 5000;

/** Glass undo / error toast with the 5-second sync-grace countdown bar. */
export function UndoToast({
  activeToast,
  canUndo,
  pendingSyncCount,
  nextSyncDeadlineMs,
  onUndo,
  onDismissToast,
}: UndoToastProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const effectiveDeadline = nextSyncDeadlineMs ?? activeToast.deadlineMs ?? null;
  const isError = activeToast.tone === 'error';
  const hasCountdown = !isError && pendingSyncCount > 0 && effectiveDeadline !== null;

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
                : (activeToast.detail ?? 'Local state updated')}
          </Text>
        </View>
      </View>

      <View style={styles.toastActions}>
        {canUndo && !activeToast.tone && (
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
  );
}

const styles = StyleSheet.create({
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
});
