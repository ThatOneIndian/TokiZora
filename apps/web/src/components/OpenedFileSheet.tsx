import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { ChipButton, Sheet } from './SheetKit';

/** Asks before adding a calendar file that was opened from Finder. */
export function OpenedFileSheet({
  name,
  onAdd,
  onClose,
}: {
  /** The file, or null when there is none to ask about. */
  name: string | null;
  onAdd: () => void;
  onClose: () => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <Sheet
      visible={name !== null}
      title="Add this calendar?"
      subtitle={name ?? undefined}
      onClose={onClose}
      testID="opened-file-sheet"
    >
      <Text style={[styles.text, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}>
        Everything in the file is copied into Tokizora. You can undo it.
      </Text>
      <View style={styles.row}>
        <ChipButton label="Add" active onPress={onAdd} testID="opened-file-add" />
        <ChipButton label="Cancel" tone="neutral" onPress={onClose} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 15, lineHeight: 22 },
  row: { flexDirection: 'row', gap: 10, marginTop: 16 },
});
