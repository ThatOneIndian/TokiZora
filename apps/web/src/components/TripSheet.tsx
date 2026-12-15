import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CalendarItem, TripEntry, TripPlan } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { tripWait } from '../utils/countdown';
import { TripAddPicker } from './TripAddPicker';
import { TripShare } from './TripShare';
import { dayLabel, describeEntryTime, describeOutsideTime } from '../utils/trips';
import { webViewStyle } from '../utils/webStyle';
import { shownTitle } from '../utils/shownTitle';
import { ChipButton, SectionLabel, Sheet } from './SheetKit';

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
  /** A new item that belongs to the trip, on the given day. */
  onNew: (tripId: string, date: string) => void;
  onEdit: (item: CalendarItem) => void;
  onClose: () => void;
}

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

export function TripSheet({
  tripId,
  layerColors,
  revision,
  load,
  onOpenItem,
  onOpenDay,
  onAdd,
  onNew,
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

  const entryRow = (entry: TripEntry, when: string): React.ReactElement => (
    <Pressable
      key={entry.item.id}
      testID="trip-entry"
      accessibilityRole="button"
      accessibilityLabel={`${shownTitle(entry.item)}, ${when}`}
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
          {when}
          {entry.item.location.trim() ? ` · ${entry.item.location.trim()}` : ''}
        </Text>
      </View>
    </Pressable>
  );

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
      {trip ? <TripShare tripId={trip.item.id} /> : null}
      {trip ? <TripAddPicker trip={trip} onNew={(date) => onNew(trip.item.id, date)} /> : null}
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
          {day.stays?.map((stay) => (
            <Text
              key={stay.id}
              testID="trip-stay"
              accessibilityLabel={`Stay, ${shownTitle(stay)}`}
              numberOfLines={1}
              style={[styles.stay, quiet]}
            >
              {'Stay  '}
              <Text style={{ color: tokens.textPrimary }}>{shownTitle(stay)}</Text>
            </Text>
          ))}
          {day.entries.map((entry) => entryRow(entry, describeEntryTime(entry)))}
          {day.entries.length === 0 && !day.stays?.length ? (
            <Text style={[styles.nothing, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>
              Nothing planned yet
            </Text>
          ) : null}
        </View>
      ))}
      {trip?.outside?.length ? (
        <View testID="trip-outside" style={[styles.day, { borderTopColor: tokens.border }]}>
          <SectionLabel>Before and after</SectionLabel>
          {trip.outside.map((entry) => entryRow(entry, describeOutsideTime(entry)))}
        </View>
      ) : null}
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
  stay: { fontSize: 12.5, paddingHorizontal: 6, paddingVertical: 2 },
  nothing: { fontSize: 12.5, paddingHorizontal: 6, paddingVertical: 4 },
});
