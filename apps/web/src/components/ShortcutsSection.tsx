import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { SectionLabel } from './SheetKit';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl ';
const alt = isMac ? '⌥' : 'Alt ';

const SHORTCUTS: Array<[string, string]> = [
  [`${mod}K`, 'Quick Add'],
  ['/', 'Search'],
  ['← →', 'Into the calendar, then to the next day with events'],
  ['↑ ↓', 'Event before or after'],
  ['Enter', 'Open the event'],
  [`${alt}↑ ${alt}↓`, '15 minutes earlier or later'],
  [`${mod}Z`, 'Undo'],
  ['Esc', 'Close what is on top'],
];

/** A finger has no use for these. */
const HAS_NO_KEYS = typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches;

/** Settings: what the keyboard can do. */
export function ShortcutsSection(): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  if (HAS_NO_KEYS) {
    return null;
  }
  const ui = { fontFamily: typography.uiFont };
  return (
    <View style={styles.section} testID="shortcuts-section">
      <SectionLabel>Keyboard</SectionLabel>
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        {SHORTCUTS.map(([keys, does]) => (
          <View key={keys} style={styles.row}>
            <Text style={[styles.keys, ui, { color: tokens.textPrimary }]}>{keys}</Text>
            <Text style={[styles.does, ui, { color: tokens.textSecondary }]}>{does}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  row: { flexDirection: 'row', gap: 12 },
  keys: { width: 96, fontSize: 12.5, lineHeight: 18, fontWeight: '600' },
  does: { flex: 1, fontSize: 12.5, lineHeight: 18 },
});
