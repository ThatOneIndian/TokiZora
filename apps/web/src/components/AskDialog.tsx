import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';
import { Backdrop, LayerModal } from './LayerModal';

export interface DialogQuestion {
  title: string;
  text: string;
  /** Top to bottom; Cancel is added below them. The dialog closes once the answer is done, also when it fails. */
  answers: Array<{ label: string; tone?: 'gold' | 'neutral' | 'coral'; onPress: () => Promise<unknown> }>;
}

/** Asks before something that replaces or removes a whole calendar or account. */
export function AskDialog({
  question,
  onClose,
  testID,
}: {
  question: DialogQuestion | null;
  onClose: () => void;
  testID: string;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const layer = useModalLayer(question !== null);
  const [busy, setBusy] = useState(false);
  if (!question) {
    return <></>;
  }
  const looks = {
    gold: { background: tokens.goldSoft, edge: tokens.gold, text: tokens.goldText },
    coral: { background: tokens.coralSoft, edge: tokens.coral, text: tokens.coralText },
    neutral: { background: 'transparent', edge: tokens.border, text: tokens.textSecondary },
  };
  const button = (label: string, onPress: () => void, look: (typeof looks)['gold']): React.ReactElement => (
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
  const answer = (act: () => Promise<unknown>): void => {
    setBusy(true);
    act()
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
        onClose();
      });
  };
  return (
    <LayerModal layer={layer} onClose={onClose}>
      <Backdrop label="Dismiss question" onClose={onClose} style={styles.backdrop}>
        <View
          testID={testID}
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
          <Text
            style={[
              styles.body,
              typography.tabularNumsStyle,
              { fontFamily: typography.uiFont, color: tokens.textSecondary },
            ]}
          >
            {question.text}
          </Text>
          {question.answers.map((a) => button(a.label, () => answer(a.onPress), looks[a.tone ?? 'gold']))}
          {button('Cancel', onClose, looks.neutral)}
        </View>
      </Backdrop>
    </LayerModal>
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
