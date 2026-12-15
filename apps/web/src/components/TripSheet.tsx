import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CalendarItem, TripEntry, TripPlan } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { tripWait } from '../utils/countdown';
import { formatDayHeaderParts } from '../utils/dates';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, Sheet } from './SheetKit';
import { shownTitle } from '../utils/shownTitle';

export interface TripSheetProps {
  /** The trip on show, or null. */
  tripId: string | null;
  layerColors: Record<string, string>;
  /** Changes whenever the calendar does, so that the plan stays right. */
  revision: number;
  load: (id: string) => Promise<TripPlan | null>;
  onOpenItem: (item: CalendarItem) => void;
  onOpenDay: (date: string) => void;
  onAdd: (date: string) => void;
  onEdit: (item: CalendarItem) => void;
  onClose: () => void;
}

const dayLabel = (date: string): string => {
  const { weekdayShort, dayNumber, monthShort } = formatDayHeaderParts(date);
  return `${weekdayShort} ${dayNumber} ${monthShort}`;
};
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "5 days · Tomorrow · 1 day still open" */
export function describeTrip(trip: TripPlan): string {
  const { startsInDays: wait, days, openDays } = trip;
  const today = days.find((day) => day.isToday);
  const counts = trip.item.countdown !== false;
  const when = trip.isOver
    ? 'over'
    : today
      ? `day ${today.number} today`
      : tripWait(wait, counts);
  return [
    count(days.length, 'day'),
    ...(when ? [when] : []),
    ...(openDays > 0 && !trip.isOver ? [`${count(openDays, 'day')} still open`] : []),
  ].join(' · ');
}

export function describeEntryTime(entry: TripEntry): string {
  const time = entry.startLabel ? `${entry.startLabel}–${entry.endLabel}` : 'All day';
  return entry.until ? `${time}, until ${dayLabel(entry.until)}` : time;
}

export function TripSheet({
  tripId,
  layerColors,
  revision,
  load,
  onOpenItem,
  onOpenDay,
  onAdd,
  onEdit,
  onClose,
}: TripSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [trip, setTrip] = useState<TripPlan | null>(null);

  useEffect(() => {
    if (!tripId) {
      setTrip(null);
      return undefined;
    }
    let stale = false;
    void load(tripId).then((plan) => {
      if (!stale) {
        setTrip(plan);
        if (!plan) {
          onClose(); // Deleted, or its creation undone.
        }
      }
    });
    return () => {
      stale = true;
    };
  }, [tripId, load, onClose, revision]);

  const text = { fontFamily: typography.uiFont, color: tokens.textPrimary };
  const quiet = { fontFamily: typography.uiFont, color: tokens.textSecondary };

  return (
    <Sheet
      visible={trip !== null}
      title={(trip && shownTitle(trip.item)) || 'Trip'}
      subtitle={trip ? describeTrip(trip) : undefined}
      onClose={onClose}
      testID="trip-sheet"
    >
      {trip ? (
        <View style={styles.top}>
          <Text style={[styles.dates, { fontFamily: typography.editorialFont, color: tokens.textPrimary }]}>
            {trip.startDate === trip.endDate
              ? dayLabel(trip.startDate)
              : `${dayLabel(trip.startDate)} – ${dayLabel(trip.endDate)}`}
          </Text>
          <ChipButton
            testID="trip-edit"
            label="Edit dates"
            accessibilityLabel={`Edit ${shownTitle(trip.item)}`}
            tone="neutral"
            onPress={() => onEdit(trip.item)}
          />
        </View>
      ) : null}
      {trip?.item.location.trim() || trip?.item.notes.trim() ? (
        <Text style={[styles.notes, quiet]}>
          {[trip.item.location.trim(), trip.item.notes.trim()].filter(Boolean).join('\n')}
        </Text>
      ) : null}

      {trip?.days.map((day) => (
        <View key={day.date} testID={`trip-day-${day.date}`} style={[styles.day, { borderTopColor: tokens.border }]}>
          <View style={styles.dayRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Show ${dayLabel(day.date)} on the calendar`}
              onPress={() => onOpenDay(day.date)}
              style={[styles.dayName, webViewStyle({ cursor: 'pointer' })]}
            >
              <Text style={[styles.dayText, typography.tabularNumsStyle, text]}>
                {`Day ${day.number}`}
                <Text style={{ color: day.isToday ? tokens.goldText : tokens.textSecondary, fontWeight: '500' }}>
                  {`  ${dayLabel(day.date)}${day.isToday ? ' · Today' : ''}`}
                </Text>
              </Text>
            </Pressable>
            <ChipButton
              testID={`trip-add-${day.date}`}
              label="Add"
              accessibilityLabel={`Add something on ${dayLabel(day.date)}`}
              tone="neutral"
              onPress={() => onAdd(day.date)}
            />
          </View>
          {day.entries.map((entry) => (
            <Pressable
              key={entry.item.id}
              testID="trip-entry"
              accessibilityRole="button"
              accessibilityLabel={`${shownTitle(entry.item)}, ${describeEntryTime(entry)}`}
              onPress={() => onOpenItem(entry.item)}
              style={(state) => [
                styles.entry,
                webViewStyle({ cursor: 'pointer' }),
                (state.pressed || (state as { hovered?: boolean }).hovered) && {
                  backgroundColor: tokens.surface,
                },
              ]}
            >
              <View
                style={[
                  styles.bar,
                  {
                    backgroundColor:
                      entry.item.colorHex ?? layerColors[entry.item.calendarId] ?? tokens.blue,
                  },
                ]}
              />
              <View style={styles.entryText}>
                <Text
                  numberOfLines={2}
                  style={[styles.entryTitle, entry.item.isCompleted && styles.completed, text]}
                >
                  {shownTitle(entry.item) || 'Untitled'}
                </Text>
                <Text numberOfLines={2} style={[styles.entryTime, typography.tabularNumsStyle, quiet]}>
                  {describeEntryTime(entry)}
                  {entry.item.location.trim() ? ` · ${entry.item.location.trim()}` : ''}
                </Text>
              </View>
            </Pressable>
          ))}
          {day.entries.length === 0 ? (
            <Text style={[styles.nothing, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
              Nothing planned yet
            </Text>
          ) : null}
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  dates: { flex: 1, fontSize: 24, lineHeight: 30 },
  notes: { fontSize: 13, lineHeight: 19 },
  day: { borderTopWidth: 1, paddingTop: 12, gap: 4 },
  dayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dayName: { flex: 1, minHeight: 36, justifyContent: 'center' },
  dayText: { fontSize: 14, fontWeight: '600' },
  entry: { flexDirection: 'row', gap: 10, minHeight: 48, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 6 },
  bar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  entryText: { flex: 1, minWidth: 0, gap: 2, justifyContent: 'center' },
  entryTitle: { fontSize: 14, fontWeight: '600' },
  entryTime: { fontSize: 12 },
  completed: { textDecorationLine: 'line-through', opacity: 0.7 },
  nothing: { fontSize: 12.5, paddingHorizontal: 6, paddingVertical: 4 },
});
