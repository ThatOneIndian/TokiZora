import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime } from '../bridge';
import { ChipButton, Toggle } from '../components/SheetKit';
import { useTheme } from '../theme/ThemeContext';
import { fallbackAlertLabel, itemAlertChoices } from './settingsText';
import { desktopShell } from './shell';

/**
 * How early to be told about one event, and whether it rings like an alarm. The web has no other
 * alerts, so there the choices show only for an alarm.
 */
export function ItemAlertSection({
  value,
  urgent,
  calendar,
  onChange,
  onUrgentChange,
}: {
  value: number | undefined;
  urgent: boolean;
  /** The item's calendar: what its first choice says depends on it. */
  calendar?: { name: string; alertLeadMin?: number | null };
  onChange: (minutes: number | undefined) => void;
  onUrgentChange: (urgent: boolean) => void;
}): React.ReactElement {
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
  const onMac = isTauriRuntime();
  const font = { fontFamily: typography.uiFont };
  return (
    <View style={styles.group} testID="inspector-alert">
      {onMac || urgent ? (
        <>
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
          {onMac ? (
            <Text style={[styles.note, font, { color: tokens.textSecondary }]}>
              {areOn
                ? 'Counted from when prep and travel begin.'
                : 'Alerts are off. Turn them on in Settings to get this one.'}
            </Text>
          ) : null}
        </>
      ) : null}
      <View style={styles.alarm}>
        <View style={styles.alarmText}>
          <Text style={[styles.alarmTitle, font, { color: tokens.textPrimary }]}>Ring like an alarm</Text>
          <Text style={[styles.note, font, { color: tokens.textSecondary }]}>
            {onMac ? 'Asks again each minute until you answer.' : 'Rings here while this page is open.'}
          </Text>
        </View>
        <Toggle testID="toggle-urgent" label="Ring like an alarm" value={urgent} onChange={onUrgentChange} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  note: { fontSize: 12, lineHeight: 17 },
  alarm: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 6 },
  alarmText: { flex: 1, minWidth: 0, gap: 2 },
  alarmTitle: { fontSize: 14, fontWeight: '600' },
});
