@file:OptIn(ExperimentalLayoutApi::class)

package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.TrashLine
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.Trash

/** What was deleted in the last thirty days: put it back, or delete it for good. Asking comes before anything final. */
@Composable
fun TrashScreen(store: CalendarStore, back: () -> Unit) {
    val theme = LocalTheme.current
    val lines = store.trash
    // The line (null: all of it) waiting for a yes.
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var isAskingAll by rememberSaveable { mutableStateOf(false) }
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle("Trash", back)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
            Note(if (lines.isEmpty()) "Nothing here." else "Kept for 30 days.")
            if (lines.isNotEmpty()) {
                TextButton({ isAskingAll = true }, Modifier.testTag("trash-empty")) { Text("Empty trash", style = ui(16, 500, theme.coralText)) }
                Card {
                    for (line in lines) TrashRow(line, store, ask = { asking = line.id })
                }
            }
        }
    }
    if (isAskingAll) Sure("Empty trash?", { isAskingAll = false }) { store.deleteForGood(null) }
    asking?.let { id -> Sure("Delete for good?", { asking = null }) { store.deleteForGood(id) } }
}

@Composable
private fun TrashRow(line: TrashLine, store: CalendarStore, ask: () -> Unit) {
    val theme = LocalTheme.current
    val title = Trash.title(line)
    val detail = listOfNotNull(Trash.kind(line), Trash.date(line, store.settings.viewZone), Trash.daysLeft(line.daysLeft)).joinToString(" · ")
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp).testTag("trash-${line.id}"), Arrangement.Center) {
        Text(title, style = ui(16, color = theme.textPrimary))
        Text(detail, style = ui(13, color = theme.textSecondary))
        FlowRow(Modifier.fillMaxWidth()) {
            TextButton({ store.restore(line.id) }, Modifier.semantics { contentDescription = "Restore $title" }) { Text("Restore", style = ui(16, 500, theme.goldText)) }
            TextButton(ask, Modifier.semantics { contentDescription = "Delete $title for good" }) { Text("Delete for good", style = ui(16, 500, theme.coralText)) }
        }
    }
}

@Composable
private fun Sure(title: String, close: () -> Unit, delete: () -> Unit) {
    val theme = LocalTheme.current
    AlertDialog(
        close, containerColor = theme.elevated,
        title = { Text(title, style = ui(20, 600)) },
        text = { Text("This can’t be undone.", style = ui(16)) },
        confirmButton = { TextButton({ close(); delete() }, Modifier.testTag("trash-sure")) { Text("Delete for good", color = theme.coralText) } },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    )
}
