import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DayNote, ProjectedDay } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { createItemId } from '../utils/dates';
import { noteEdit, spokenDay } from '../utils/dayNotes';
import { webViewStyle } from '../utils/webStyle';
import { PencilMark } from './PencilMark';

/** The quiet pencil beside a day's number: "Add a note for Tuesday 8 December". */
export function DayNoteButton({ date, onPress }: { date: string; onPress: () => void }): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <Pressable
      testID={`add-note-${date}`}
      accessibilityRole="button"
      accessibilityLabel={`Add a note for ${spokenDay(date)}`}
      hitSlop={8}
      onPress={onPress}
      style={[styles.add, webViewStyle({ cursor: 'pointer' })]}
    >
      <PencilMark size={12} color={tokens.textTertiary} />
    </Pressable>
  );
}

/** A note as small type with its pencil; pressing it turns it into a text field. */
function NoteLine({
  note,
  date,
  startEditing,
  onDone,
}: {
  note: DayNote | null;
  date: string;
  startEditing: boolean;
  onDone: () => void;
}): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { run } = useEngine();
  const [editing, setEditing] = useState(startEditing);
  const [text, setText] = useState(note?.text ?? '');
  const finished = useRef(false);
  const font = { fontFamily: typography.uiFont, color: tokens.textSecondary };

  const leave = (save: boolean): void => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    const edit = save ? noteEdit(note, date, text, () => createItemId('note')) : null;
    if (edit) {
      void run(edit.command, edit.note);
    }
    setEditing(false);
    onDone();
  };

  if (editing) {
    return (
      <View style={styles.line}>
        <PencilMark size={11} color={tokens.gold} />
        <TextInput
          testID="note-input"
          autoFocus
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => leave(true)}
          onBlur={() => leave(true)}
          onKeyPress={(e) => {
            if (e.nativeEvent.key === 'Escape') {
              leave(false);
            }
          }}
          placeholder="A note for this day"
          placeholderTextColor={tokens.textTertiary}
          accessibilityLabel={`Note for ${spokenDay(date)}`}
          style={[styles.input, webViewStyle({ outlineStyle: 'none' }), font, { borderBottomColor: tokens.gold, color: tokens.textPrimary }]}
        />
      </View>
    );
  }
  return (
    <Pressable
      testID="day-note"
      hitSlop={{ top: 12, bottom: 12 }}
      accessibilityRole="button"
      accessibilityLabel={`Note, ${note?.text ?? ''}. Edit`}
      onPress={() => {
        finished.current = false;
        setText(note?.text ?? '');
        setEditing(true);
      }}
      style={[styles.line, webViewStyle({ cursor: 'text' })]}
    >
      <View style={styles.mark}>
        <PencilMark size={11} color={tokens.textTertiary} />
      </View>
      <Text numberOfLines={2} style={[styles.text, font]}>
        {note?.text}
      </Text>
    </Pressable>
  );
}

/**
 * The strip under the all-day area, one cell for each shown day, with the notes of the day. It takes no room when
 * no shown day has a note and none is being added.
 */
export function DayNotesRow({
  days,
  gutterWidth,
  adding,
  onAdded,
}: {
  days: ProjectedDay[];
  gutterWidth: number;
  /** The day a new note is being typed for. */
  adding: string | null;
  onAdded: () => void;
}): React.ReactElement | null {
  const { tokens } = useTheme();
  if (adding === null && !days.some((day) => day.dayNotes?.length)) {
    return null;
  }
  return (
    <View testID="day-notes" style={[styles.row, { borderTopColor: tokens.border }]}>
      <View style={[styles.spacer, { width: gutterWidth, borderRightColor: tokens.border }]} />
      <View style={styles.columns}>
        {days.map((day, idx) => (
          <View
            key={day.date}
            style={[styles.cell, idx < days.length - 1 && { borderRightWidth: 1, borderRightColor: tokens.border }]}
          >
            {day.dayNotes?.map((note) => (
              <NoteLine key={note.id} note={note} date={day.date} startEditing={false} onDone={() => undefined} />
            ))}
            {adding === day.date ? <NoteLine key={`new-${adding}`} note={null} date={day.date} startEditing onDone={onAdded} /> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  add: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', borderTopWidth: 1 },
  spacer: { borderRightWidth: 1 },
  columns: { flex: 1, flexDirection: 'row', minWidth: 0 },
  cell: { flex: 1, minWidth: 0, paddingVertical: 3, paddingHorizontal: 6, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 5, minHeight: 20 },
  mark: { paddingTop: 2 },
  text: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 16 },
  input: { flex: 1, minWidth: 0, minHeight: 20, fontSize: 12, paddingVertical: 1, borderBottomWidth: 1 },
});
