import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { matchCities } from '../utils/moon';
import { ChipButton, SectionLabel, Toggle } from './SheetKit';
import { ViewSwitchRow } from './ViewSwitchRow';

/** About a screen of cities. */
const SHOWN = 12;

/** Settings > Moon and sun: which city's sun and moon are drawn, or none. */
export function SkySection(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { enginePreferences, setEnginePreferences } = useEngine();
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState('');
  const cities = useAnswer(choosing || enginePreferences.skyCity ? { method: 'listCities' } : null);
  const chosen = cities?.find((city) => city.id === enginePreferences.skyCity);
  const text = { fontFamily: typography.uiFont, color: tokens.textPrimary };

  const pick = (skyCity: string | null): void => {
    setChoosing(false);
    setQuery('');
    void setEnginePreferences({ skyCity });
  };

  return (
    <View style={styles.section} testID="settings-sky">
      <SectionLabel>Moon and sun</SectionLabel>
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        <View style={styles.row}>
          <Text style={[styles.value, text]} testID="sky-city">
            {enginePreferences.skyCity ? (chosen ? `${chosen.name}, ${chosen.country}` : '…') : 'Off'}
          </Text>
          <ChipButton
            testID="sky-change"
            label={choosing ? 'Close' : 'Change…'}
            tone="neutral"
            accessibilityLabel={choosing ? 'Close the list of cities' : 'Change the city for moon and sun'}
            onPress={() => setChoosing((open) => !open)}
          />
        </View>
        {choosing ? (
          <View style={styles.picker}>
            <TextInput
              testID="sky-search"
              value={query}
              onChangeText={setQuery}
              placeholder="Search for a city"
              placeholderTextColor={tokens.textTertiary}
              accessibilityLabel="Search for a city"
              autoFocus
              style={[styles.search, text, { backgroundColor: tokens.surface, borderColor: tokens.border }]}
            />
            <View style={styles.list} accessibilityRole="list">
              {query.trim() === '' ? (
                <ChipButton testID="sky-off" label="Off" tone="neutral" active={!enginePreferences.skyCity} accessibilityLabel="Show no moon and sun" onPress={() => pick(null)} />
              ) : null}
              {matchCities(cities ?? [], query, SHOWN).map((city) => (
                <ChipButton
                  key={city.id}
                  testID={`sky-city-${city.id}`}
                  label={`${city.name} · ${city.country}`}
                  tone="neutral"
                  active={city.id === enginePreferences.skyCity}
                  accessibilityLabel={`${city.name}, ${city.country}`}
                  onPress={() => pick(city.id)}
                />
              ))}
            </View>
          </View>
        ) : null}
        {enginePreferences.skyCity ? (
          <>
            <ViewSwitchRow name="goldenHours" title="Show golden and blue hour" hint="Thin marks beside the hours of the day." />
            <View style={styles.row}>
              <View style={styles.switchText}>
                <Text style={[styles.value, text]}>Golden hour ends at the horizon</Text>
                <Text style={[styles.meta, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
                  It then starts when the sun is above the horizon, not a little below it.
                </Text>
              </View>
              <Toggle
                testID="switch-goldenAboveHorizon"
                label="Golden hour ends at the horizon"
                value={enginePreferences.goldenAboveHorizon ?? false}
                onChange={(on) => void setEnginePreferences({ goldenAboveHorizon: on })}
              />
            </View>
          </>
        ) : null}
        <Text style={[styles.meta, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
          Worked out on this device. Nothing is looked up online.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  value: { fontSize: 14, fontWeight: '600', flex: 1 },
  switchText: { flex: 1, minWidth: 0, gap: 4 },
  picker: { gap: 8 },
  search: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 44, fontSize: 14 },
  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  meta: { fontSize: 11.5, lineHeight: 16 },
});
