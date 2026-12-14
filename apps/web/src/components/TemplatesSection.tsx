import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ItemTemplate } from '../bridge';
import { useAnswer } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { formatDuration } from '../utils/dates';
import { webViewStyle } from '../utils/webStyle';
import { SectionLabel } from './SheetKit';
import { TemplateEditor } from './TemplateEditor';

/** The templates saved from events, to change or remove. */
export function TemplatesSection(): React.ReactElement {
  const { tokens, typography } = useTheme();
  const templates = useAnswer({ method: 'listTemplates' });
  const [editing, setEditing] = useState<ItemTemplate | null>(null);
  const ui = { fontFamily: typography.uiFont };
  return (
    <View style={styles.section} testID="templates-section">
      <SectionLabel>Templates</SectionLabel>
      {templates && templates.length > 0 ? (
        templates.map((t) => (
          <Pressable
            key={t.id}
            testID={`template-row-${t.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Edit template ${t.name}`}
            onPress={() => setEditing(t)}
            style={({ pressed }) => [
              styles.row,
              webViewStyle({ cursor: 'pointer' }),
              { backgroundColor: tokens.glass, borderColor: tokens.border, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text numberOfLines={1} style={[styles.name, ui, { color: tokens.textPrimary }]}>
              {t.name}
            </Text>
            <Text numberOfLines={1} style={[styles.detail, ui, { color: tokens.textSecondary }]}>
              {[t.title, t.durationMin ? formatDuration(t.durationMin) : null].filter(Boolean).join(' · ')}
            </Text>
          </Pressable>
        ))
      ) : (
        <Text style={[styles.detail, ui, { color: tokens.textSecondary }]}>
          Templates you save from an event appear here.
        </Text>
      )}
      {editing ? <TemplateEditor key={editing.id} template={editing} onClose={() => setEditing(null)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  row: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, gap: 2, minHeight: 44, justifyContent: 'center' },
  name: { fontSize: 14, fontWeight: '600' },
  detail: { fontSize: 12.5, lineHeight: 18 },
});
