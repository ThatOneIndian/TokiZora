import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { ChipButton } from './SheetKit';

/** A slim, dismissible note in the page flow (never over the calendar). Makes no backup by itself. */
export function BackupReminder({
  onBackUp,
  onNotNow,
}: {
  onBackUp: () => void;
  onNotNow: () => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <View
      testID="backup-reminder"
      role="status"
      accessibilityLiveRegion="polite"
      style={[styles.bar, { backgroundColor: tokens.goldSoft, borderBottomColor: tokens.border }]}
    >
      <Text style={[styles.text, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
        It has been a while since your last backup.
      </Text>
      <View style={styles.actions}>
        <ChipButton label="Back up now" active onPress={onBackUp} testID="reminder-back-up" />
        <ChipButton label="Not now" tone="neutral" onPress={onNotNow} testID="reminder-not-now" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  text: { fontSize: 13, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: 8 },
});
