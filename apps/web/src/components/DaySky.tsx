import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSky } from '../hooks/useSky';
import { useTheme } from '../theme/ThemeContext';
import { skySentence } from '../utils/moon';
import { MoonDisc } from './MoonDisc';

/** The moon and the hours of sunrise and sunset at the right of the Day header; nothing without a city. */
export function DaySky({ date }: { date: string }): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const sky = useSky(date, date);
  const day = sky?.byDate[date];
  if (!sky || !day) {
    return null;
  }
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={skySentence(day)}
      pointerEvents="none"
      style={styles.line}
    >
      <MoonDisc size={14} lit={day.moon.lit} isWaxing={day.moon.isWaxing} lat={sky.lat} />
      <Text numberOfLines={1} style={[styles.times, typography.tabularNumsStyle, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
        {day.polar ?? `${day.sunriseLabel} ↑  ${day.sunsetLabel} ↓`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { position: 'absolute', right: 8, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  times: { fontSize: 11, letterSpacing: 0.2 },
});
