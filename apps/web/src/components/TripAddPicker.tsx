import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TripPlan } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { formatDayHeaderParts } from '../utils/dates';
import { firstOpenDay, itemStartDate, tripPicks } from '../utils/trips';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel } from './SheetKit';
import { shownTitle } from '../utils/shownTitle';

const dayWithYear = (date: string): string => {
  const { weekdayShort, dayNumber, monthShort } = formatDayHeaderParts(date);
  return `${weekdayShort} ${dayNumber} ${monthShort} ${date.slice(0, 4)}`;
};

/** "Add to this trip": pick something that exists, or start a new item on the first open day. */
export function TripAddPicker({
  trip,
  onNew,
}: {
  trip: TripPlan;
  onNew: (date: string) => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { allItems, layers, preferences, run } = useEngine();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { id } = trip.item;
  const picks = useMemo(
    () =>
      open
        ? tripPicks(allItems, layers, { id, startDate: trip.startDate, endDate: trip.endDate }, preferences.viewTz, query)
        : [],
    [open, allItems, layers, id, trip.startDate, trip.endDate, preferences.viewTz, query],
  );
  const text = { fontFamily: typography.uiFont, color: tokens.textPrimary };

  return (
    <View style={styles.wrap} testID="trip-add">
      <View style={styles.head}>
        <ChipButton
          testID="trip-add-toggle"
          label="Add to this trip"
          tone="neutral"
          active={open}
          onPress={() => setOpen((was) => !was)}
        />
        {open ? (
          <ChipButton
            testID="trip-new"
            label="New item"
            tone="neutral"
            onPress={() => onNew(firstOpenDay(trip.days) ?? trip.startDate)}
          />
        ) : null}
      </View>
      {open ? (
        <>
          <TextInput
            testID="trip-pick-input"
            value={query}
            onChangeText={setQuery}
            placeholder="Find something to add"
            placeholderTextColor={tokens.textTertiary}
            accessibilityLabel="Find something to add to this trip"
            style={[
              styles.input,
              webViewStyle({ outlineStyle: 'none' }),
              { backgroundColor: tokens.surface, borderColor: tokens.borderHover, color: tokens.textPrimary, fontFamily: typography.uiFont },
            ]}
          />
          {picks.length === 0 ? (
            <Text style={[styles.none, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
              Nothing to add.
            </Text>
          ) : (
            <View>
              <SectionLabel>Nearest first</SectionLabel>
              {picks.map((pick) => {
                const date = itemStartDate(pick, preferences.viewTz);
                const when = date ? dayWithYear(date) : 'No day yet';
                return (
                  <Pressable
                    key={pick.id}
                    testID="trip-pick"
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${pick.title || 'Untitled'}, ${when}, to ${trip.item.title}`}
                    onPress={() => {
                      void run({ kind: 'updateItem', item: { ...pick, tripId: id } }, `Added to ${trip.item.title || 'the trip'}`);
                    }}
                    style={(state) => [
                      styles.pick,
                      webViewStyle({ cursor: 'pointer' }),
                      (state.pressed || (state as { hovered?: boolean }).hovered) && { backgroundColor: tokens.surface },
                    ]}
                  >
                    <Text numberOfLines={1} style={[styles.pickTitle, text]}>
                      {shownTitle(pick) || 'Untitled'}
                    </Text>
                    <Text style={[styles.pickWhen, typography.tabularNumsStyle, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
                      {when}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  head: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { minHeight: 44, borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, fontSize: 15 },
  none: { fontSize: 12.5, paddingHorizontal: 6 },
  pick: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44, borderRadius: 10, paddingHorizontal: 6 },
  pickTitle: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '600' },
  pickWhen: { fontSize: 12 },
});
