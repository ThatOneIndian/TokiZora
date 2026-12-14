import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { switchOn, type ViewSwitch } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { Toggle } from './SheetKit';

export interface ViewSwitchRowProps {
  name: ViewSwitch;
  title: string;
  hint: string;
}

/** One yes/no choice about how views look, read from and written to `preferences.switches`. */
export function ViewSwitchRow({ name, title, hint }: ViewSwitchRowProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { preferences, setSwitch } = useEngine();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text style={[styles.title, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>{title}</Text>
        <Text style={[styles.hint, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>{hint}</Text>
      </View>
      <Toggle
        testID={`switch-${name}`}
        label={title}
        value={switchOn(preferences, name)}
        onChange={(on) => setSwitch(name, on)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 14, fontWeight: '600' },
  hint: { fontSize: 12.5, lineHeight: 18 },
});
