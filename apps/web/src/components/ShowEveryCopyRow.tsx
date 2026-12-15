import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { Toggle } from './SheetKit';

/** One yes/no choice: show the same event once, or once for every calendar that has it. */
export function ShowEveryCopyRow(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { enginePreferences, setEnginePreferences } = useEngine();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text style={[styles.title, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>Show every copy</Text>
        <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
          The same event in several calendars is normally shown once.
        </Text>
      </View>
      <Toggle
        testID="show-every-copy"
        label="Show every copy"
        value={enginePreferences.showEveryCopy === true}
        onChange={(showEveryCopy) => void setEnginePreferences({ showEveryCopy })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 14, fontWeight: '600' },
  hint: { fontSize: 12.5, lineHeight: 17 },
});
