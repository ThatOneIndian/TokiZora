import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CalendarItem, ItemTemplate } from '../bridge';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { createItemId } from '../utils/dates';
import { templateNamed, tidyTemplateName } from '../utils/templates';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton } from './SheetKit';

/** "Save as template…" in an item's form: asks for a name, then keeps the item's plan under it. */
export function SaveAsTemplate({ getItem }: { getItem: () => CalendarItem }): React.ReactElement {
  const engine = useEngine();
  const [draft, setDraft] = useState<ItemTemplate | null>(null);
  return (
    <>
      <ChipButton
        testID="inspector-save-template"
        label="Save as template…"
        tone="neutral"
        onPress={() => void engine.ask({ method: 'templateFromItem', item: getItem() }).then(setDraft)}
      />
      {draft ? <NameDialog suggested={draft} onClose={() => setDraft(null)} /> : null}
    </>
  );
}

function NameDialog({ suggested, onClose }: { suggested: ItemTemplate; onClose: () => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const engine = useEngine();
  const layer = useModalLayer(true);
  const templates = useAnswer({ method: 'listTemplates' });
  const [name, setName] = useState(suggested.name);
  const tidy = tidyTemplateName(name);
  const replaced = templateNamed(templates ?? [], tidy);

  const save = (): void => {
    if (!tidy) {
      return;
    }
    const template = { ...suggested, id: createItemId('tpl'), name: tidy };
    void engine.run({ kind: 'upsertTemplate', template }, `Saved template “${tidy}”`).then((res) => {
      if (res) {
        onClose();
      }
    });
  };
  const ui = { fontFamily: typography.uiFont };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={layer.guardClose(onClose)}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss question" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View
          testID="template-dialog"
          style={[
            styles.card,
            webViewStyle({ boxShadow: '0 24px 64px rgba(6, 7, 16, 0.45)' }),
            { backgroundColor: tokens.elevated, borderColor: tokens.borderHover },
          ]}
        >
          <Text accessibilityRole="header" style={[styles.title, ui, { color: tokens.textPrimary }]}>
            Save as template
          </Text>
          <Text style={[styles.body, ui, { color: tokens.textSecondary }]}>
            Type the name after a slash in Quick Add to use it.
          </Text>
          <TextInput
            testID="template-name"
            accessibilityLabel="Template name"
            value={name}
            onChangeText={setName}
            onSubmitEditing={save}
            autoFocus
            selectTextOnFocus
            style={[
              styles.input,
              webViewStyle({ outlineStyle: 'none' }),
              ui,
              { backgroundColor: tokens.surface, borderColor: tokens.gold, color: tokens.textPrimary },
            ]}
          />
          <Text testID="template-replaces" accessibilityLiveRegion="polite" style={[styles.body, ui, { color: tokens.textSecondary, minHeight: 18 }]}>
            {replaced ? `Replaces the template “${replaced.name}”.` : ' '}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={!tidy}
            onPress={save}
            style={({ pressed }) => [
              styles.button,
              webViewStyle({ cursor: tidy ? 'pointer' : 'not-allowed' }),
              {
                backgroundColor: tokens.goldSoft,
                borderColor: tokens.gold,
                opacity: !tidy ? 0.5 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Text style={[styles.buttonText, ui, { color: tokens.goldText }]}>Save</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.button,
              webViewStyle({ cursor: 'pointer' }),
              { borderColor: tokens.border, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={[styles.buttonText, ui, { color: tokens.textSecondary }]}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, backgroundColor: 'rgba(6, 7, 16, 0.55)' },
  card: { width: '100%', maxWidth: 340, borderRadius: 16, borderWidth: 1, padding: 18, gap: 10 },
  title: { fontSize: 16, fontWeight: '600' },
  body: { fontSize: 13 },
  input: { fontSize: 15, borderRadius: 10, borderWidth: 1.5, paddingHorizontal: 12, paddingVertical: 10 },
  button: { minHeight: 42, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  buttonText: { fontSize: 13.5, fontWeight: '600' },
});
