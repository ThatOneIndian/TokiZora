import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { movesByDefault } from '../utils/runLate';
import { Toggle } from './SheetKit';

export interface FlexibleToggleProps {
  item: CalendarItem;
  disabled?: boolean;
  onChange: (isFlexible: boolean | undefined) => void;
}

/** "Can move if I'm late"; stored only when it differs from what the kind does by itself. */
export function FlexibleToggle({ item, disabled, onChange }: FlexibleToggleProps): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  if (item.kind !== 'event' && item.kind !== 'task') {
    return null;
  }
  const fallback = movesByDefault(item);
  const on = item.isFlexible ?? fallback;
  const ui = { fontFamily: typography.uiFont };
  return (
    <View style={styles.row} testID="inspector-flexible">
      <View style={styles.text}>
        <Text style={[styles.title, ui, { color: tokens.textPrimary }]}>Can move if I’m late</Text>
        <Text style={[styles.note, ui, { color: tokens.textSecondary }]}>Running late may push it back.</Text>
      </View>
      <Toggle
        testID="toggle-flexible"
        label="Can move if I’m late"
        value={on}
        disabled={disabled}
        onChange={(next) => onChange(next === fallback ? undefined : next)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 12.5, lineHeight: 18 },
});
