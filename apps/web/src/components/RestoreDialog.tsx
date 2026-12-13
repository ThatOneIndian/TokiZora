import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';

export interface RestoreQuestion {
  /** What is in the backup and that the current calendar is kept first. */
  text: string;
  onRestore: () => Promise<unknown>;
}

/** Asks before a backup replaces the whole calendar. */
export function RestoreDialog({
  question,
  onClose,
}: {
  question: RestoreQuestion | null;
  onClose: () => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const layer = useModalLayer(question !== null);
  const [busy, setBusy] = useState(false);
  if (!question) {
    return <></>;
  }
  const button = (
    label: string,
    onPress: () => void,
    look: { background: string; edge: string; text: string },
  ): React.ReactElement => (
    <Pressable
      key={label}
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        webViewStyle({ cursor: 'pointer' }),
        { backgroundColor: look.background, borderColor: look.edge, opacity: busy ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text style={[styles.buttonText, { fontFamily: typography.uiFont, color: look.text }]}>
        {label}
      </Text>
    </Pressable>
  );
  const restore = (): void => {
    setBusy(true);
    question
      .onRestore()
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
        onClose();
      });
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={layer.guardClose(onClose)}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss question"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          testID="restore-dialog"
          style={[
            styles.card,
            webViewStyle({ boxShadow: '0 24px 64px rgba(6, 7, 16, 0.45)' }),
            { backgroundColor: tokens.elevated, borderColor: tokens.borderHover },
          ]}
        >
          <Text
            accessibilityRole="header"
            style={[styles.title, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}
          >
            Replace your calendar with this backup?
          </Text>
          <Text
            style={[
              styles.body,
              typography.tabularNumsStyle,
              { fontFamily: typography.uiFont, color: tokens.textSecondary },
            ]}
          >
            {question.text}
          </Text>
          {button('Restore', restore, { background: tokens.goldSoft, edge: tokens.gold, text: tokens.goldText })}
          {button('Cancel', onClose, { background: 'transparent', edge: tokens.border, text: tokens.textSecondary })}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(6, 7, 16, 0.55)',
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  title: { fontSize: 16, fontWeight: '600' },
  body: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  button: {
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  buttonText: { fontSize: 13.5, fontWeight: '600' },
});
