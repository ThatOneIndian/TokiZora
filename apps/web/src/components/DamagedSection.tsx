import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { ChipButton, SectionLabel } from './SheetKit';

/** Settings: items no day can show because their dates are damaged. Nothing at all when there are none. */
export function DamagedSection(): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const { run, preferences } = useEngine();
  const items = useAnswer({ method: 'listUnreadable' });
  const ui = { fontFamily: typography.uiFont };
  if (!items?.length) {
    return null;
  }
  return (
    <View style={styles.section} testID="damaged-section">
      <SectionLabel>Damaged items</SectionLabel>
      <Text style={[styles.detail, ui, { color: tokens.textSecondary }]}>
        Their dates can’t be read, so they are on no day. Everything else is shown as usual.
      </Text>
      {items.map((item) => {
        const title = item.title || 'Untitled';
        return (
          <View
            key={item.id}
            testID={`damaged-row-${item.id}`}
            style={[styles.row, { backgroundColor: tokens.glass, borderColor: tokens.border }]}
          >
            <Text numberOfLines={2} style={[styles.name, ui, { color: tokens.textPrimary }]}>
              {title}
            </Text>
            <ChipButton
              label="Delete"
              tone="neutral"
              accessibilityLabel={`Delete ${title}`}
              onPress={() => void run({ kind: 'removeItem', itemId: item.id, viewTz: preferences.viewTz })}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  detail: { fontSize: 12.5, lineHeight: 18 },
  row: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  name: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
