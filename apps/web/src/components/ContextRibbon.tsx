import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CalendarItem, ProjectedDay } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { glassBlurStyle, webTextStyle, webViewStyle } from '../utils/webStyle';

export interface ContextRibbonProps {
  days: ProjectedDay[];
  contextRibbons: CalendarItem[];
  onPressItem: (item: CalendarItem) => void;
  compact?: boolean;
}

interface RibbonSpan {
  key: string;
  item: CalendarItem;
  startIndex: number;
  spanCount: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) {
    return `rgba(232, 200, 122, ${alpha})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(232, 200, 122, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function computeRibbonSpans(
  days: ProjectedDay[],
  contextRibbons: CalendarItem[],
): RibbonSpan[] {
  const spans: RibbonSpan[] = [];
  if (days.length === 0) {
    return spans;
  }

  for (const item of contextRibbons) {
    let runStart = -1;
    for (let i = 0; i <= days.length; i += 1) {
      const activeHere =
        i < days.length &&
        days[i].contextRibbons.some((ctx) => ctx.id === item.id);
      if (activeHere && runStart === -1) {
        runStart = i;
      } else if (!activeHere && runStart !== -1) {
        spans.push({
          key: `${item.id}-${runStart}`,
          item,
          startIndex: runStart,
          spanCount: i - runStart,
        });
        runStart = -1;
      }
    }
  }

  return spans;
}

export function ContextRibbon({
  days,
  contextRibbons,
  onPressItem,
  compact = false,
}: ContextRibbonProps): React.ReactElement | null {
  const { tokens, typography, isDark } = useTheme();
  const spans = computeRibbonSpans(days, contextRibbons);

  if (spans.length === 0 || days.length === 0) {
    return null;
  }

  const totalCols = days.length;

  return (
    <View style={styles.container}>
      {spans.map((span) => {
        const accent = span.item.colorHex ?? tokens.gold;
        const leftPct = `${(span.startIndex / totalCols) * 100}%` as const;
        const widthPct = `${(span.spanCount / totalCols) * 100}%` as const;

        return (
          <View
            key={span.key}
            style={[styles.track, { height: compact ? 22 : 26 }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Context: ${span.item.title}`}
              onPress={() => onPressItem(span.item)}
              style={({ pressed }) => [
                styles.pillWrap,
                webViewStyle({ cursor: 'pointer' }),
                {
                  left: leftPct,
                  width: widthPct,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <View
                style={[
                  styles.pill,
                  glassBlurStyle(10),
                  {
                    height: compact ? 20 : 24,
                    backgroundColor: hexToRgba(accent, isDark ? 0.16 : 0.18),
                    borderColor: hexToRgba(accent, isDark ? 0.36 : 0.44),
                    borderLeftColor: accent,
                  },
                ]}
              >
                <Text style={[styles.sparkle, { color: accent }]}>✦</Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.title,
                    webTextStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' }),
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.textPrimary,
                      fontSize: compact ? 11 : 12,
                    },
                  ]}
                >
                  {span.item.title}
                </Text>
                {!compact && span.item.location.trim().length > 0 && (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.location,
                      {
                        fontFamily: typography.uiFont,
                        color: tokens.textSecondary,
                      },
                    ]}
                  >
                    · {span.item.location}
                  </Text>
                )}
              </View>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    gap: 4,
  },
  track: {
    position: 'relative',
    width: '100%',
  },
  pillWrap: {
    position: 'absolute',
    top: 0,
    paddingHorizontal: 3,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderLeftWidth: 3,
    overflow: 'hidden',
  },
  sparkle: {
    fontSize: 10,
    fontWeight: '700',
  },
  title: {
    fontWeight: '600',
    flexShrink: 1,
  },
  location: {
    fontSize: 11,
    flexShrink: 2,
  },
});
