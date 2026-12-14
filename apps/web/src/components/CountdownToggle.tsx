import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { countsDownByDefault, repeatsDaily } from '../utils/countdown';
import { Toggle } from './SheetKit';

export interface CountdownToggleProps {
  item: CalendarItem;
  /** Where the item stands in the form, which may differ from what was stored. */
  scheduled: boolean;
  disabled?: boolean;
  onChange: (countdown: boolean | undefined) => void;
}

/** "Count down the days"; stored only when it differs from what the item kind does by itself. */
export function CountdownToggle({ item, scheduled, disabled, onChange }: CountdownToggleProps): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  if (!scheduled || repeatsDaily(item.rrule)) {
    return null;
  }
  const fallback = countsDownByDefault(item);
  const on = item.countdown ?? fallback;
  return (
    <View style={styles.row} testID="inspector-countdown">
      <Text style={[styles.label, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>Count down the days</Text>
      <Toggle
        testID="toggle-countdown"
        label="Count down the days"
        value={on}
        disabled={disabled}
        onChange={(next) => onChange(next === fallback ? undefined : next)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 },
  label: { fontSize: 14, fontWeight: '600', flex: 1 },
});
