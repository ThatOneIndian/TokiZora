import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { MAX_COPY_STRIPS, copiesLine } from '../utils/copies';

/** A 3 px strip at the right edge of a card for each other calendar that holds the same event. */
export function CopyStrips({ item }: { item: Pick<CalendarItem, 'copies'> }): React.ReactElement | null {
  const { tokens } = useTheme();
  const copies = (item.copies ?? []).slice(0, MAX_COPY_STRIPS);
  if (copies.length === 0) {
    return null;
  }
  return (
    <>
      {copies.map((copy, i) => (
        <View
          key={copy.itemId}
          testID="copy-strip"
          aria-hidden
          pointerEvents="none"
          style={[styles.strip, { right: i * 3, backgroundColor: copy.colorHex ? resolveThemeAccent(copy.colorHex, tokens) : tokens.textTertiary }]}
        />
      ))}
    </>
  );
}

/** "Also in Work, Family" in the details of an item; nothing when it has no copies. */
export function CopiesLine({ item }: { item: Pick<CalendarItem, 'copies'> }): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const line = copiesLine(item);
  return line ? <Text style={[styles.line, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>{line}</Text> : null;
}

const styles = StyleSheet.create({
  line: { fontSize: 14 },
  strip: { position: 'absolute', top: 0, bottom: 0, width: 3 },
});
