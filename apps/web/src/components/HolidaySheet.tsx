import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem, HolidayCalendar } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { holidayLocalName } from '../utils/builtInItems';
import { CopiesLine } from './CopyStrips';
import { Sheet } from './SheetKit';
import { shownTitle } from '../utils/shownTitle';

export interface HolidaySheetProps {
  /** The holiday (or phone-calendar item) to show; null closes the card. */
  item: CalendarItem | null;
  calendars: HolidayCalendar[];
  /** The date as written for the person, e.g. "Mon, 11 Jan 2027". */
  dateLabel: string;
  onClose: () => void;
}

/** A holiday is read-only: this card says what it is and nothing else. */
export function HolidaySheet({ item, calendars, dateLabel, onClose }: HolidaySheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const local = item ? holidayLocalName(item) : null;
  const calendarName =
    calendars.find((c) => item?.calendarId === c.calendarId)?.name ?? 'Holidays';
  return (
    <Sheet
      visible={item !== null}
      title={item ? shownTitle(item) : 'Holiday'}
      subtitle="Read-only. Switch holidays off in Calendars."
      onClose={onClose}
      testID="holiday-sheet"
    >
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        {local ? (
          <Text
            testID="holiday-local-name"
            // @ts-expect-error `lang` is a DOM attribute react-native-web passes through.
            lang="ja"
            style={[styles.local, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}
          >
            {local}
          </Text>
        ) : null}
        <Text style={[styles.line, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
          {dateLabel}
        </Text>
        <Text style={[styles.line, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
          {calendarName}
        </Text>
        {item ? <CopiesLine item={item} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 8 },
  local: { fontSize: 20, fontWeight: '600' },
  line: { fontSize: 14 },
});
