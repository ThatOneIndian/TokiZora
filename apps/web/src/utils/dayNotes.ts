import type { Command, DayNote } from '../bridge';

/** "Tuesday 8 December": a day as a screen reader says it. */
export function spokenDay(date: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return `${parts.weekday} ${parts.day} ${parts.month}`;
}

/** "1 note", "3 notes"; nothing for none. */
export function noteWords(count: number): string {
  return count === 0 ? '' : `${count} ${count === 1 ? 'note' : 'notes'}`;
}

export interface NoteEdit {
  command: Command;
  /** The words of the undo note. */
  note: string;
}

/** What leaving the note's text field does: a new note, a changed one, a deleted one (empty text), or nothing. */
export function noteEdit(existing: DayNote | null, date: string, typed: string, newId: () => string): NoteEdit | null {
  const text = typed.trim();
  if (existing) {
    if (text === '') {
      return { command: { kind: 'deleteDayNote', noteId: existing.id }, note: 'Note removed' };
    }
    return text === existing.text ? null : { command: { kind: 'upsertDayNote', note: { ...existing, text } }, note: 'Note changed' };
  }
  return text === '' ? null : { command: { kind: 'upsertDayNote', note: { id: newId(), date, text } }, note: 'Note added' };
}
