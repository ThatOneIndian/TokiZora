package app.hoshizora.tokizora.ui

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.model.BackupJob
import app.hoshizora.tokizora.model.BackupOutcome
import app.hoshizora.tokizora.model.Backups
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.TreeFolder
import java.io.IOException

/** A backup is the whole calendar, so it may be much bigger than an `.ics` file. */
private const val MAX_BACKUP_BYTES = 100 * 1024 * 1024

/** Copies of the whole calendar: now, into a folder every week, and back from a file. */
@Composable
fun BackupCard(store: CalendarStore) = Card("Backup") {
    val theme = LocalTheme.current
    val context = LocalContext.current
    val state = store.backup
    val zone = store.settings.viewZone
    val create = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(TreeFolder.MIME)) { uri ->
        // Made again now: the app may have been rebuilt while the picker was open, and nothing is kept for it.
        if (uri != null) store.backupTo { write(context, uri, it) }
    }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) readText(context, uri, store, MAX_BACKUP_BYTES)?.let(store::ask)
    }
    val tree = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) BackupJob.choose(context, uri) { report(store, it, isQuiet = true) }
    }
    TextButton({
        if (state.folder != null) BackupJob.check(context, force = true) { report(store, it) }
        else store.prepareBackup()?.let { create.launch(it.fileName) }
    }, Modifier.testTag("backup-now"), contentPadding = PaddingValues()) { Text("Back up now", style = ui(16, 500, theme.goldText)) }
    // Some file apps label .json files as something else, so any file can be chosen; the engine says if it isn't a backup.
    TextButton({ open.launch(arrayOf(TreeFolder.MIME, "*/*")) }, Modifier.testTag("backup-restore"), contentPadding = PaddingValues()) {
        Text("Restore…", style = ui(16, 500, theme.goldText))
    }
    store.keptSummary?.createdMs?.let { made ->
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Before the last restore · ${Backups.stamp(made, zone, LocalHour12.current)}", Modifier.weight(1f), style = ui(16, color = theme.textPrimary))
            TextButton({ store.askBringBack() }, Modifier.testTag("backup-bring-back")) { Text("Bring back", style = ui(15, 500, theme.goldText)) }
        }
    }
    ValueRow("Keep copies in", state.folder?.let { state.folderName } ?: "Not set")
    TextButton({ tree.launch(null) }, Modifier.testTag("backup-choose"), contentPadding = PaddingValues()) { Text("Choose folder…", style = ui(16, 500, theme.goldText)) }
    if (state.folder != null) {
        TextButton({ BackupJob.stop(context) }, Modifier.testTag("backup-stop"), contentPadding = PaddingValues()) { Text("Stop keeping copies", style = ui(16, 500, theme.goldText)) }
    }
    state.lastMs?.let { Note("Last copy: ${Backups.stamp(it, zone, LocalHour12.current)}") }
    state.problem?.let { Note(it, isError = true) }
    Note("With a folder chosen, a copy is made once a week, even with Tokizora closed. The newest 8 are kept; nothing else in the folder is touched.")

    store.offer?.let { offer ->
        AlertDialog(
            store::cancelRestore, containerColor = theme.elevated,
            title = { Text("Replace your calendar with this backup?", style = ui(20, 600)) },
            text = { Text(Backups.question(offer.summary, zone), style = ui(15)) },
            confirmButton = { TextButton({ store.restore() }, Modifier.testTag("restore-confirm")) { Text("Restore", color = theme.goldText) } },
            dismissButton = { TextButton(store::cancelRestore, Modifier.testTag("restore-cancel")) { Text("Cancel") } },
        )
    }
}

private fun report(store: CalendarStore, outcome: BackupOutcome, isQuiet: Boolean = false) {
    when (outcome) {
        is BackupOutcome.Saved -> store.toast = CalendarStore.Toast("Backup saved.")
        BackupOutcome.Empty -> if (!isQuiet) store.toast = CalendarStore.Toast("Nothing to back up yet.")
        is BackupOutcome.Failed -> store.fail(outcome.text)
        BackupOutcome.Skipped -> Unit
    }
}

internal fun write(context: Context, uri: Uri, text: String): Boolean = try {
    // "wt" also shortens a longer file that is being replaced.
    val out = context.contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
    out.use { it.write(text.toByteArray()) }
    true
} catch (_: IOException) {
    false
} catch (_: RuntimeException) {
    false
}
