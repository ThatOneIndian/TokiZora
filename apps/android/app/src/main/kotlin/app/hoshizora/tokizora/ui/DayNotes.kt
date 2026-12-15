package app.hoshizora.tokizora.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.DayNote
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

/** The longest a day note can be. */
const val NOTE_LIMIT = 200

/** What is stored: one line, trimmed, no longer than [NOTE_LIMIT]. Empty means "no note". */
fun cleanNote(raw: String): String = raw.replace(Regex("\\s*\\R\\s*"), " ").trim().take(NOTE_LIMIT).trimEnd()

/** "1 note", "2 notes"; null for none, so a spoken label adds nothing. */
fun noteCount(count: Int): String? = when (count) {
    0 -> null
    1 -> "1 note"
    else -> "$count notes"
}

/**
 * The notes of a day as slim lines under the all-day area: a pencil mark and small text, no pill. A tap turns a line
 * into a text field in place (Save on the keyboard, Delete beside it); a blank one is deleted. [Screens.addNote] opens
 * an empty field for a new note.
 */
@Composable
fun DayNoteStrip(day: ProjectedDay, store: CalendarStore, screens: Screens) {
    val isAdding = screens.addNote
    if (day.dayNotes.isEmpty() && !isAdding) return
    val date = LocalDate.parse(day.date)
    var editing by remember(day.date) { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp)) {
        for (note in day.dayNotes) {
            if (editing == note.id) NoteField(note.text, isNew = false, { text -> store.saveNote(date, text, note.id); editing = null }, { store.deleteNote(note.id); editing = null })
            else NoteLine(note) { editing = note.id; screens.addNote = false }
        }
        if (isAdding) NoteField("", isNew = true, { text -> store.saveNote(date, text); screens.addNote = false }, { screens.addNote = false })
    }
}

@Composable
private fun NoteLine(note: DayNote, open: () -> Unit) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClickLabel = "Edit note", onClick = open).spokenAs("Note, ${note.text}").testTag("day-note"),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Edit, null, Modifier.size(14.dp), tint = theme.textTertiary)
        Text(note.text, style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun NoteField(start: String, isNew: Boolean, save: (String) -> Unit, delete: () -> Unit) {
    var text by remember { mutableStateOf(start) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        Field(
            text, "Note", Modifier.weight(1f).testTag("day-note-field"), size = 14,
            options = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            actions = KeyboardActions(onAny = { save(text) }),
        ) { text = it.take(NOTE_LIMIT) }
        TextButton(delete, Modifier.heightIn(min = 48.dp).testTag("day-note-delete")) {
            Text(if (isNew) "Cancel" else "Delete", style = ui(14, 500, LocalTheme.current.goldText))
        }
    }
}

/** The pencil mark that says a day has a note, where there is no room for the text. */
@Composable
fun NoteMark(modifier: Modifier = Modifier) = Icon(Icons.Default.Edit, null, modifier.size(11.dp), tint = LocalTheme.current.textTertiary)

/** The notes under an agenda day's heading, as quiet lines. Editing is done in Day. */
@Composable
fun AgendaNotes(notes: List<DayNote>, open: () -> Unit) {
    val theme = LocalTheme.current
    for (note in notes) Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = open).spokenAs("Note, ${note.text}").testTag("agenda-note"),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        Icon(Icons.Default.Edit, null, Modifier.padding(start = 4.dp).size(14.dp), tint = theme.textTertiary)
        Text(note.text, style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
