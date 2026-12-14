import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime } from '../bridge';
import { ChipButton } from '../components/SheetKit';
import { useTheme } from '../theme/ThemeContext';
import { fallbackAlertLabel, itemAlertChoices } from './settingsText';
import { desktopShell } from './shell';

/** How early to be told about one event. Renders nothing on the web, which has no alerts. */
export function ItemAlertSection({
  value,
  calendar,
  onChange,
}: {
  value: number | undefined;
  /** The item's calendar: what its first choice says depends on it. */
  calendar?: { name: string; alertLeadMin?: number | null };
  onChange: (minutes: number | undefined) => void;
}): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const [areOn, setAreOn] = useState(true);
  const [settingMin, setSettingMin] = useState(5);
  useEffect(() => {
    if (isTauriRuntime()) {
      desktopShell.getSettings().then(
        (s) => {
          setAreOn(s.alertsEnabled);
          setSettingMin(s.alertLeadMin);
        },
        () => undefined,
      );
    }
  }, []);
  if (!isTauriRuntime()) {
    return null;
  }
  const font = { fontFamily: typography.uiFont };
  return (
    <View style={styles.group} testID="inspector-alert">
      <Text style={[styles.label, font, { color: tokens.textTertiary }]}>ALERT</Text>
      <View style={styles.row}>
        {itemAlertChoices(value, fallbackAlertLabel(calendar, settingMin)).map(({ minutes, label }) => (
          <ChipButton
            key={label}
            label={label}
            tone="neutral"
            active={minutes === value}
            accessibilityLabel={`Alert: ${label}`}
            onPress={() => onChange(minutes)}
          />
        ))}
      </View>
      <Text style={[styles.note, font, { color: tokens.textSecondary }]}>
        {areOn
          ? 'Counted from when prep and travel begin.'
          : 'Alerts are off. Turn them on in Settings to get this one.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  note: { fontSize: 12, lineHeight: 17 },
});
