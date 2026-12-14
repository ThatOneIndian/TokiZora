import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EnginePreferences, HolidayCalendar, HolidayCountry, WeekStart } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import type { ThemeMode } from '../theme/tokens';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';
import { WEEK_STARTS, WEEK_START_NAMES } from './SettingsSheet';

export interface SetupChoices {
  theme: ThemeMode;
  weekStart: WeekStart | null;
  holidays: HolidayCountry[];
  alerts: boolean;
}

export interface SetupSheetProps {
  visible: boolean;
  /** The theme when the sheet opens: Skip goes back to it. */
  theme: ThemeMode;
  enginePreferences: EnginePreferences;
  deviceWeekStart: WeekStart;
  holidayCalendars: HolidayCalendar[];
  /** The Mac app offers event alerts too. */
  offerAlerts: boolean;
  /** The theme is shown at once, so the choice can be seen before it is kept. */
  onPreviewTheme: (theme: ThemeMode) => void;
  onDone: (choices: SetupChoices) => void;
  onSkip: () => void;
}

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: 'yozora', label: 'Yozora · night' },
  { value: 'asazora', label: 'Asazora · day' },
];

/** What changes with these choices; nothing is stored until Done. */
export function setupPatch(choices: SetupChoices): Partial<EnginePreferences> {
  return { weekStart: choices.weekStart, holidays: choices.holidays };
}

/** Shown once, on a brand-new calendar. Every row has a calm default; Skip keeps them all. */
export function SetupSheet({
  visible,
  theme,
  enginePreferences,
  deviceWeekStart,
  holidayCalendars,
  offerAlerts,
  onPreviewTheme,
  onDone,
  onSkip,
}: SetupSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [original] = useState<ThemeMode>(theme);
  const [chosenTheme, setChosenTheme] = useState<ThemeMode>(theme);
  const [weekStart, setWeekStart] = useState<WeekStart | null>(enginePreferences.weekStart ?? null);
  const [holidays, setHolidays] = useState<HolidayCountry[]>(
    holidayCalendars.filter((c) => c.isOn).map((c) => c.country),
  );
  const [alerts, setAlerts] = useState(false);
  const body = [styles.body, { fontFamily: typography.uiFont, color: tokens.textSecondary }];
  const card = [styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }];

  const skip = (): void => {
    onPreviewTheme(original);
    onSkip();
  };

  const toggleHoliday = (country: HolidayCountry): void =>
    setHolidays((now) =>
      holidayCalendars
        .map((c) => c.country)
        .filter((c) => (c === country ? !now.includes(c) : now.includes(c))),
    );

  return (
    <Sheet
      visible={visible}
      title="Make it yours"
      subtitle="You can change all of this later in Settings."
      onClose={skip}
      testID="setup-sheet"
      footer={
        <View style={styles.footer}>
          <ChipButton testID="setup-skip" label="Skip" tone="neutral" onPress={skip} />
          <ChipButton
            testID="setup-done"
            label="Done"
            active
            tone="gold"
            onPress={() => onDone({ theme: chosenTheme, weekStart, holidays, alerts })}
          />
        </View>
      }
    >
      <View style={styles.section}>
        <SectionLabel>Theme</SectionLabel>
        <View style={card}>
          <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Theme">
            {THEMES.map((t) => (
              <ChipButton
                key={t.value}
                testID={`setup-theme-${t.value}`}
                label={t.label}
                active={chosenTheme === t.value}
                tone={chosenTheme === t.value ? 'gold' : 'neutral'}
                onPress={() => {
                  setChosenTheme(t.value);
                  onPreviewTheme(t.value);
                }}
              />
            ))}
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel>Week starts on</SectionLabel>
        <View style={card}>
          <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Week starts on">
            {WEEK_STARTS.map((w) => {
              const active = weekStart === w.value;
              return (
                <ChipButton
                  key={w.label}
                  testID={`setup-week-${w.value ?? 'device'}`}
                  label={w.label}
                  active={active}
                  tone={active ? 'gold' : 'neutral'}
                  accessibilityLabel={`Week starts on ${w.label}`}
                  onPress={() => setWeekStart(w.value)}
                />
              );
            })}
          </View>
          <Text style={body}>
            {weekStart
              ? `Month and week views begin on ${WEEK_START_NAMES[weekStart]}.`
              : `This device starts the week on ${WEEK_START_NAMES[deviceWeekStart]}.`}
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel>Holidays</SectionLabel>
        <View style={card}>
          <View style={styles.chipRow} accessibilityLabel="Holidays">
            <ChipButton
              testID="setup-holidays-none"
              label="None"
              active={holidays.length === 0}
              tone={holidays.length === 0 ? 'gold' : 'neutral'}
              onPress={() => setHolidays([])}
            />
            {holidayCalendars.map((c) => {
              const on = holidays.includes(c.country);
              return (
                <ChipButton
                  key={c.country}
                  testID={`setup-holidays-${c.country}`}
                  label={c.country === 'jp' ? 'Japan' : 'United States'}
                  active={on}
                  tone={on ? 'gold' : 'neutral'}
                  accessibilityLabel={`Holidays ${c.country === 'jp' ? 'Japan' : 'United States'}`}
                  onPress={() => toggleHoliday(c.country)}
                />
              );
            })}
          </View>
          <Text style={body}>Public holidays appear on your calendar, read-only. Pick as many as you like.</Text>
        </View>
      </View>

      {offerAlerts ? (
        <View style={styles.section}>
          <SectionLabel>Alerts</SectionLabel>
          <View style={card}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
                  Alert me before events
                </Text>
                <Text style={body}>A notification when it is time to leave or get ready.</Text>
              </View>
              <Toggle testID="setup-alerts" label="Alert me before events" value={alerts} onChange={setAlerts} />
            </View>
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
