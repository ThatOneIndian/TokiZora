import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { copyText } from '../utils/clipboard';
import { saveTextFile } from '../utils/saveText';
import { ChipButton } from './SheetKit';

/** The trip as text for people without the app. The text is ready before a press, which the clipboard needs. */
export function TripShare({ tripId }: { tripId: string }): React.ReactElement {
  const { preferences, showInfo, showError } = useEngine();
  const [open, setOpen] = useState(false);
  const { viewTz } = preferences;
  const text = useAnswer({ method: 'tripText', id: tripId, viewTz, format: 'text' });
  const markdown = useAnswer({ method: 'tripText', id: tripId, viewTz, format: 'markdown' });

  const save = (file: { fileName: string; text: string } | null): void => {
    if (file) {
      saveTextFile(file).then(
        (name) => showInfo('Saved', `${name} is in your downloads.`),
        showError,
      );
    }
  };

  return (
    <View style={styles.row}>
      <ChipButton testID="trip-share" label="Share" tone="neutral" active={open} onPress={() => setOpen((was) => !was)} />
      {open ? (
        <>
          <ChipButton
            testID="trip-copy-text"
            label="Copy as text"
            tone="neutral"
            disabled={!text}
            onPress={() => {
              if (text) {
                void copyText(text.text).then((copied) => (copied ? showInfo('Copied') : showInfo('Not copied', 'The browser did not allow it.')));
              }
            }}
          />
          <ChipButton testID="trip-save-text" label="Save as text…" tone="neutral" disabled={!text} onPress={() => save(text)} />
          <ChipButton testID="trip-save-markdown" label="Save as Markdown…" tone="neutral" disabled={!markdown} onPress={() => save(markdown)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
