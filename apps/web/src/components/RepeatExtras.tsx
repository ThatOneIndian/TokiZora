import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { afterDoneDays, countedYear } from '../utils/seriesEdit';
import { webViewStyle } from '../utils/webStyle';

function useFieldStyle() {
  const { tokens, typography } = useTheme();
  return [
    styles.input,
    typography.tabularNumsStyle,
    webViewStyle({ outlineStyle: 'none' }),
    { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary, fontFamily: typography.uiFont },
  ];
}

/** The number of "Days after it is done…". Always holds a valid number; a bad entry is put right when left. */
export function RepeatAfterField({ value, onChange }: { value: number; onChange: (days: number) => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const field = useFieldStyle();
  const [text, setText] = useState(String(value));
  return (
    <View style={styles.row} testID="inspector-repeat-after">
      <TextInput
        testID="repeat-after-days"
        accessibilityLabel="Days after it is done"
        keyboardType="number-pad"
        maxLength={4}
        value={text}
        onChangeText={(next) => {
          const clean = next.replace(/\D/g, '');
          setText(clean);
          const days = afterDoneDays(clean);
          if (days !== null) {
            onChange(days);
          }
        }}
        onBlur={() => setText(String(afterDoneDays(text) ?? value))}
        style={[field, styles.short]}
      />
      <Text style={[styles.note, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>days after it is done</Text>
    </View>
  );
}

/** "Counts from" for yearly items: birthdays and anniversaries show their number. */
export function CountsFromField({
  value,
  ownYear,
  onChange,
}: {
  value: number | null | undefined;
  ownYear: number;
  onChange: (year: number | undefined) => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const field = useFieldStyle();
  const [text, setText] = useState(value ? String(value) : '');
  const tooLate = /^\d{4}$/.test(text) && countedYear(text, ownYear) === undefined;
  const ui = { fontFamily: typography.uiFont };
  return (
    <View style={styles.group} testID="inspector-counts-from">
      <View style={styles.row}>
        <Text style={[styles.label, ui, { color: tokens.textPrimary }]}>Counts from</Text>
        <TextInput
          testID="counts-from-year"
          accessibilityLabel="Counts from year"
          keyboardType="number-pad"
          maxLength={4}
          placeholder="Year"
          placeholderTextColor={tokens.textTertiary}
          value={text}
          onChangeText={(next) => {
            const clean = next.replace(/\D/g, '');
            setText(clean);
            onChange(countedYear(clean, ownYear));
          }}
          style={[field, styles.short]}
        />
      </View>
      <Text style={[styles.note, ui, { color: tooLate ? tokens.coralText : tokens.textSecondary }]}>
        {tooLate ? `Not after ${ownYear}.` : 'Birthdays and anniversaries show their number.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  label: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 12.5, lineHeight: 18 },
  input: { borderRadius: 9, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 8, fontSize: 13.5 },
  short: { width: 76, textAlign: 'center' },
});
