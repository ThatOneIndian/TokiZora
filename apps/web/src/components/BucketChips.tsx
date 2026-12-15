import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { PLACES, bucketFor, placeOf } from '../utils/taskBuckets';
import { ChipButton } from './SheetKit';

/** "For: This week / This month / Someday" of an item that has no time. */
export function BucketChips({
  item,
  today,
  disabled,
  onChange,
}: {
  item: Pick<CalendarItem, 'bucket'>;
  today: string;
  disabled?: boolean;
  onChange: (bucket: CalendarItem['bucket']) => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const here = placeOf(item);
  return (
    <View style={styles.row} testID="inspector-bucket">
      <Text style={[styles.label, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}>FOR</Text>
      <View style={styles.chips}>
        {PLACES.map((place) => (
          <ChipButton
            key={place.key}
            label={place.title}
            tone="neutral"
            active={here === place.key}
            disabled={disabled}
            accessibilityLabel={`For: ${place.title}`}
            onPress={() => onChange(here === place.key ? item.bucket : bucketFor(place.span, today))}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: 7 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
