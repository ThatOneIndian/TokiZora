import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';

export interface TravelAddressFieldProps {
  label: string;
  value: string | null;
  placeholder: string;
  testID: string;
  disabled?: boolean;
  /** Called once on blur/submit with the trimmed value (null when cleared), only if changed. */
  onCommit: (next: string | null) => void;
}

/** Address input that commits as one undoable change on blur or Enter, not per keystroke. */
export function TravelAddressField({
  label,
  value,
  placeholder,
  testID,
  disabled = false,
  onCommit,
}: TravelAddressFieldProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [text, setText] = useState(value ?? '');

  /** Last value we committed or received, so blur + unmount never commit the same text twice. */
  const committed = useRef<string | null>(value ?? null);

  useEffect(() => {
    setText(value ?? '');
    committed.current = value ?? null;
  }, [value]);

  const commit = (): void => {
    const trimmed = text.trim();
    const next = trimmed.length > 0 ? trimmed : null;
    if (next !== committed.current) {
      committed.current = next;
      onCommit(next);
    }
  };

  // Closing the sheet (Escape, close button, backdrop) unmounts the field before a blur is
  // guaranteed to fire: flush what was typed so it is never lost.
  const latest = useRef({ text, onCommit });
  latest.current = { text, onCommit };
  useEffect(
    () => () => {
      const { text: t, onCommit: commitLatest } = latest.current;
      const trimmed = t.trim();
      const next = trimmed.length > 0 ? trimmed : null;
      if (next !== committed.current) {
        committed.current = next;
        commitLatest(next);
      }
    },
    [],
  );

  return (
    <View style={styles.field}>
      <Text
        style={[
          styles.label,
          { fontFamily: typography.uiFont, color: tokens.textTertiary },
        ]}
      >
        {label}
      </Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={text}
        editable={!disabled}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        placeholder={placeholder}
        placeholderTextColor={tokens.textTertiary}
        maxLength={200}
        style={[
          styles.input,
          webViewStyle({ outlineStyle: 'none' }),
          {
            fontFamily: typography.uiFont,
            color: tokens.textPrimary,
            backgroundColor: tokens.surface,
            borderColor: tokens.border,
            opacity: disabled ? 0.6 : 1,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 4 },
  label: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.3 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    minHeight: 40,
  },
});
