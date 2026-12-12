import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { SeriesScope } from '../bridge';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';

export interface ScopeQuestion {
  title: string;
  scopes: SeriesScope[];
  destructive?: boolean;
  onChoose: (scope: SeriesScope) => void;
}

const SCOPE_LABELS: Record<SeriesScope, string> = {
  one: 'Only this one',
  following: 'This and following',
  all: 'All of them',
};

/** Asks which part of a repeating item a change is for. */
export function ScopeDialog({
  question,
  onClose,
}: {
  question: ScopeQuestion | null;
  onClose: () => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const layer = useModalLayer(question !== null);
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
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        webViewStyle({ cursor: 'pointer' }),
        { backgroundColor: look.background, borderColor: look.edge, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <Text style={[styles.buttonText, { fontFamily: typography.uiFont, color: look.text }]}>
        {label}
      </Text>
    </Pressable>
  );
  const choice = question.destructive
    ? { background: tokens.coralSoft, edge: tokens.coral, text: tokens.coralText }
    : { background: tokens.goldSoft, edge: tokens.gold, text: tokens.goldText };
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
          testID="scope-dialog"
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
            {question.title}
          </Text>
          <Text style={[styles.body, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
            This is a repeating item.
          </Text>
          {question.scopes.map((scope) =>
            button(
              SCOPE_LABELS[scope],
              () => {
                onClose();
                question.onChoose(scope);
              },
              choice,
            ),
          )}
          {button('Cancel', onClose, {
            background: 'transparent',
            edge: tokens.border,
            text: tokens.textSecondary,
          })}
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
    maxWidth: 340,
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
  },
  body: {
    fontSize: 13,
    marginBottom: 4,
  },
  button: {
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  buttonText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
});
