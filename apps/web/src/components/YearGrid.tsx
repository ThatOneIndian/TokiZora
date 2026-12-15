import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { switchOn } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { layerDisplayName, sortLayers } from '../utils/layers';
import { buildYearMonths, yearColumns } from '../utils/yearGrid';
import { ChipButton } from './SheetKit';
import { YearMonthCard } from './YearMonthCard';

const PAD = 12;
const GAP = 10;
const CARD_PAD = 8;

/** The calendars picked in the filter; kept while the app is open, so that leaving the year and coming back does not lose it. */
let remembered: string[] = [];

/** Twelve small months, shaded by how busy each day is. A day opens the day, a month name opens the month. */
export function YearGrid({
  onZoomToDay,
  onOpenMonth,
}: {
  onZoomToDay: (date: string) => void;
  onOpenMonth: (month: string) => void;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { anchorDate, todayDateStr, preferences, weekStart, layers } = useEngine();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth);
  const [picked, setPicked] = useState(remembered);
  const year = Number(anchorDate.slice(0, 4));
  const plan = useAnswer({ method: 'projectYear', year, viewTz: preferences.viewTz, calendarIds: picked.length > 0 ? picked : null });
  const months = useMemo(() => (plan && plan.year === year ? buildYearMonths(plan, weekStart) : []), [plan, year, weekStart]);
  const calendars = useMemo(() => sortLayers(layers).filter((layer) => !layer.id.startsWith('holidays:')), [layers]);

  const columns = yearColumns(width);
  const cardWidth = (width - 2 * PAD - GAP * (columns - 1)) / columns;
  const cellWidth = (cardWidth - 2 * CARD_PAD - 2) / 7;
  const shadeBusy = switchOn(preferences, 'busyShading');

  const pick = (next: string[]): void => {
    remembered = next;
    setPicked(next);
  };

  return (
    <View testID="year-grid" style={[styles.root, { backgroundColor: tokens.sky }]}>
      {calendars.length > 1 ? (
        <View style={styles.filter} accessibilityRole="toolbar" accessibilityLabel="Calendars shown">
          <ChipButton testID="year-filter-all" label="All" tone="neutral" active={picked.length === 0} onPress={() => pick([])} />
          {calendars.map((layer) => (
            <ChipButton
              key={layer.id}
              label={layerDisplayName(layer)}
              tone="neutral"
              active={picked.includes(layer.id)}
              onPress={() => {
                const next = picked.includes(layer.id) ? picked.filter((id) => id !== layer.id) : [...picked, layer.id];
                pick(next.length === calendars.length ? [] : next);
              }}
            />
          ))}
        </View>
      ) : null}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <View style={styles.grid}>
          {months.map((model) => (
            <View key={model.month} style={{ width: cardWidth }}>
              <YearMonthCard
                model={model}
                weekStart={weekStart}
                today={todayDateStr}
                shadeBusy={shadeBusy}
                cellWidth={cellWidth}
                onDay={onZoomToDay}
                onMonth={onOpenMonth}
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minWidth: 0 },
  filter: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: PAD, paddingTop: 10 },
  scroll: { flex: 1 },
  content: { padding: PAD },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
});
