import React from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { CalendarItem, ViewMode } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { countdownWords } from '../utils/countdown';
import { webTextStyle, webViewStyle } from '../utils/webStyle';
import { shownTitle } from '../utils/shownTitle';

/** From this width the line sits in the TopBar; below it, Day view gets a slim row of its own. */
export const COUNTDOWN_BAR_MIN_WIDTH = 1000;

export interface CountdownLineProps {
  variant: 'bar' | 'row';
  viewMode: ViewMode;
  onOpen: (item: CalendarItem) => void;
}

function Entries({ variant, onOpen }: Pick<CountdownLineProps, 'variant' | 'onOpen'>): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const { preferences } = useEngine();
  const found = useAnswer({ method: 'countdowns', viewTz: preferences.viewTz, limit: variant === 'bar' ? 2 : 1 });
  if (!found || found.length === 0) {
    return null;
  }
  return (
    <View testID={`countdown-${variant}`} style={variant === 'bar' ? styles.bar : [styles.row, { borderBottomColor: tokens.border }]}>
      {found.map((entry) => (
        <Pressable
          key={entry.item.id}
          accessibilityRole="button"
          accessibilityLabel={`${shownTitle(entry.item) || 'Untitled'}, ${countdownWords(entry.days)}`}
          onPress={() => onOpen(entry.item)}
          style={({ pressed }) => [styles.entry, webViewStyle({ cursor: 'pointer' }), pressed && { opacity: 0.7 }]}
        >
          <Text style={[styles.star, { color: tokens.goldText }]}>✦</Text>
          <Text
            numberOfLines={1}
            style={[
              styles.title,
              webTextStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' }),
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            {shownTitle(entry.item) || 'Untitled'}
          </Text>
          <Text
            style={[
              styles.when,
              typography.tabularNumsStyle,
              webTextStyle({ whiteSpace: 'nowrap' }),
              { fontFamily: typography.uiFont, color: tokens.textSecondary },
            ]}
          >
            {countdownWords(entry.days)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** What is being counted down to: up to two entries in the TopBar, or one slim row in Day view on narrow screens. */
export function CountdownLine({ variant, viewMode, onOpen }: CountdownLineProps): React.ReactElement | null {
  const { width } = useWindowDimensions();
  const { todayDateStr } = useEngine();
  const wide = width >= COUNTDOWN_BAR_MIN_WIDTH;
  if (variant === 'bar' ? !wide : wide || viewMode !== 'day') {
    return null;
  }
  // A new day counts again from the start.
  return <Entries key={todayDateStr} variant={variant} onOpen={onOpen} />;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 16, flexShrink: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 28, paddingHorizontal: 12, borderBottomWidth: 1 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28, flexShrink: 1, minWidth: 0 },
  star: { fontSize: 11, fontWeight: '700' },
  title: { fontSize: 12.5, fontWeight: '600', maxWidth: 180, flexShrink: 1 },
  when: { fontSize: 12, flexShrink: 0 },
});
