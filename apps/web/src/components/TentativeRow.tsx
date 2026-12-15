import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { Toggle } from './SheetKit';

/** "Holds the time, but may still change." A read-only item shows it as text. */
export function TentativeRow({
  value,
  readOnly,
  onChange,
}: {
  value: boolean;
  readOnly: boolean;
  onChange: (next: boolean) => void;
}): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const ui = { fontFamily: typography.uiFont };
  if (readOnly) {
    return value ? (
      <Text testID="inspector-tentative-text" style={[styles.note, ui, { color: tokens.textSecondary }]}>
        Tentative. Holds the time, but may still change.
      </Text>
    ) : null;
  }
  return (
    <View style={styles.row} testID="inspector-tentative">
      <View style={styles.text}>
        <Text style={[styles.title, ui, { color: tokens.textPrimary }]}>Tentative</Text>
        <Text style={[styles.note, ui, { color: tokens.textSecondary }]}>Holds the time, but may still change.</Text>
      </View>
      <Toggle testID="toggle-tentative" label="Tentative" value={value} onChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 12.5, lineHeight: 18 },
});
