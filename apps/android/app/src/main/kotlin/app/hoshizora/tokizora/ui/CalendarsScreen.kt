package app.hoshizora.tokizora.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.hoshizora.tokizora.core.IcsExport
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.model.AlertChoices
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.DeviceCalendars
import java.io.File
import java.io.IOException

private const val MIME = "text/calendar"
private const val MAX_IMPORT_BYTES = 25 * 1024 * 1024

/** The calendars on this phone: show, export or remove one, and bring one in from a file. */
@Composable
fun CalendarsScreen(store: CalendarStore, back: () -> Unit) {
    val theme = LocalTheme.current
    val context = LocalContext.current
    /** The calendar in the form ("" for a new one). */
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    /** The calendar being saved ("" for all): Android answers after this screen may have been rebuilt. */
    var saving by rememberSaveable { mutableStateOf("") }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) readIn(context, uri, store) }
    val create = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(MIME)) { uri ->
        if (uri != null) store.export(calendar = saving.ifEmpty { null })?.let { save(context, uri, it, store) }
    }
    fun export(calendar: String?) {
        saving = calendar.orEmpty()
        store.export(calendar = calendar)?.let { create.launch(it.fileName) }
    }
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle("Calendars", back)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
            val rows = store.calendars
            rows.forEach { row ->
                val layer = row.layer
                Card {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        val color = layer.color?.let(theme::accent) ?: theme.gold
                        Box(Modifier.padding(end = 12.dp).size(12.dp).background(color, CircleShape))
                        Box(Modifier.weight(1f)) { Switching(layer.displayName, layer.subscription.showOnHome) { store.setShown(layer, it) } }
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Note("${row.count} ${if (row.count == 1) "item" else "items"}") }
                        if (layer.sharing == null) {
                            TextButton({ editing = layer.id }, Modifier.semantics { contentDescription = "Edit ${layer.displayName}" }) { Text("Edit", style = ui(15, 500, theme.goldText)) }
                        }
                        if (row.count > 0) {
                            TextButton({ export(layer.id) }, Modifier.semantics { contentDescription = "Export ${layer.displayName}" }) { Text("Export", style = ui(15, 500, theme.goldText)) }
                        }
                        if (!layer.isMain) {
                            TextButton({ removing = layer.id }, Modifier.semantics { contentDescription = "Remove ${layer.displayName}" }) { Text("Remove", style = ui(15, 500, theme.coralText)) }
                        }
                    }
                }
            }
            Note(if (rows.isEmpty()) "Your calendar appears here once it has something in it." else "Turned-off calendars stay here but don’t show in your days.")
            Card {
                Switching("Show every copy", store.preferences.showEveryCopy, Modifier.testTag("show-every-copy")) { store.setShowEveryCopy(it) }
                Note("An event that is in several calendars is shown once.")
            }
            HolidaysCard(store)
            DeviceCard(store)
            Card {
                TextButton({ editing = "" }, Modifier.testTag("new-calendar"), contentPadding = PaddingValues()) { Text("New calendar", style = ui(16, 500, theme.goldText)) }
                // Some file apps label .ics files as something else, so any file can be chosen; the engine says if it isn't one.
                TextButton({ open.launch(arrayOf(MIME, "*/*")) }, Modifier.testTag("import-ics"), contentPadding = PaddingValues()) {
                    Text("Import .ics file", style = ui(16, 500, theme.goldText))
                }
                if (rows.isNotEmpty()) {
                    TextButton({ export(null) }, Modifier.testTag("export-all"), contentPadding = PaddingValues()) { Text("Export everything", style = ui(16, 500, theme.goldText)) }
                }
                Note("Google, Apple and Outlook calendars can all be saved as .ics files.")
            }
        }
    }
    editing?.let { id -> CalendarForm(store.calendars.firstOrNull { it.layer.id == id }?.layer, store) { editing = null } }
    val layer = removing?.let { id -> store.calendars.firstOrNull { it.layer.id == id }?.layer } ?: return
    AlertDialog(
        { removing = null }, containerColor = theme.elevated,
        title = { Text("Remove “${layer.displayName}”?", style = ui(20, 600)) },
        text = { Text("Everything in it goes too. You can undo this right after.", style = ui(15)) },
        confirmButton = { TextButton({ removing = null; store.removeCalendar(layer) }) { Text("Remove", color = theme.coralText) } },
        dismissButton = { TextButton({ removing = null }) { Text("Keep") } },
    )
}

/** Public holidays, worked out on the phone by rule: shown in your days, never saved with your calendar. */
@Composable
private fun HolidaysCard(store: CalendarStore) = Card("Holidays") {
    val theme = LocalTheme.current
    val on = store.holidayCalendars.filter { it.isOn }.map { it.country }.toSet()
    for (calendar in store.holidayCalendars) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.padding(end = 12.dp).size(12.dp).background(theme.accent(calendar.colorHex), CircleShape))
            Switching(calendar.name, calendar.isOn, Modifier.testTag("holiday-${calendar.country}")) {
                store.setHolidays(if (it) on + calendar.country else on - calendar.country)
            }
        }
    }
    Note("Japan’s days also show their Japanese name. Tap one to read it; they can’t be changed.")
}

/** The calendars of the phone's own calendar app. */
@Composable
private fun DeviceCard(store: CalendarStore) = Card("On this device") {
    val theme = LocalTheme.current
    val context = LocalContext.current
    val settings = store.settings
    var isAllowed by remember { mutableStateOf(DeviceCalendars.isAllowed(context)) }
    var wasRefused by rememberSaveable { mutableStateOf(false) }
    val ask = rememberAsk(Manifest.permission.READ_CALENDAR) {
        isAllowed = it
        wasRefused = !it
        settings.deviceCalendarsOn = it
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { isAllowed = DeviceCalendars.isAllowed(context) }
    Switching("Show my device’s calendars", settings.deviceCalendarsOn && isAllowed, Modifier.testTag("device-calendars")) {
        if (it && !isAllowed) ask() else settings.deviceCalendarsOn = it
    }
    if (wasRefused && !isAllowed) {
        Note("Tokizora isn’t allowed to read your calendars.", isError = true)
        TextButton({
            context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
        }, contentPadding = PaddingValues()) { Text("Allow in device settings", style = ui(16, 500, theme.goldText)) }
        return@Card
    }
    if (settings.deviceCalendarsOn) for (calendar in store.deviceCalendars) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.padding(end = 12.dp).size(12.dp).background(theme.accent(calendar.colorHex), CircleShape))
            Switching(calendar.name, calendar.id !in settings.hiddenDeviceCalendars, detail = calendar.account.takeIf { it != calendar.name }) {
                settings.hiddenDeviceCalendars = if (it) settings.hiddenDeviceCalendars - calendar.id else settings.hiddenDeviceCalendars + calendar.id
            }
        }
    }
    Note("Everything in your device’s calendar app, Google included, from a year ago to two years ahead. Tokizora only shows these; tap one to open it there.")
}

/** Makes a calendar, or changes the name and color of one. */
@Composable
private fun CalendarForm(layer: Layer?, store: CalendarStore, close: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(layer?.displayName.orEmpty()) }
    // A new one gets the first color that no other calendar has.
    var alert by rememberSaveable { mutableStateOf(layer?.subscription?.alertLeadMin) }
    var color by rememberSaveable { mutableStateOf(if (layer == null) COLORS.map { it.first }.firstOrNull { it !in store.layerColors.values } else layer.color) }
    val problem = store.nameProblem(name, layer)
    val nameFocus = remember { FocusRequester() }
    AlertDialog(
        close, containerColor = LocalTheme.current.elevated,
        title = { Text(if (layer == null) "New calendar" else "Edit calendar", style = ui(20, 600)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Field(name, "Name, such as Japan Trip", Modifier.focusRequester(nameFocus).testTag("calendar-name"), size = 18) { name = it }
                LaunchedEffect(Unit) { if (layer == null) nameFocus.requestFocus() }
                val custom = color?.takeIf { hex -> COLORS.none { it.first == hex } }?.let { listOf(it to "Custom") }.orEmpty()
                Choice("Color", listOf(null to "None") + COLORS + custom, color) { color = it }
                Note(problem ?: "Everything in it gets this color. Floating times stay teal.", isError = problem != null)
                Box(Modifier.testTag("calendar-alert")) { Choice("Alert", AlertChoices.options(alert, "As in Settings"), alert) { alert = it } }
                Note(if (store.settings.alertsOn) "For events in it that have no alert of their own." else "Alerts are off. Turn them on in Settings to get these.")
            }
        },
        confirmButton = {
            TextButton({ if (store.saveCalendar(layer, name, color, alert)) close() }, Modifier.testTag("calendar-save"), enabled = problem == null && name.isNotBlank()) { Text("Save") }
        },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    )
}

/** Another app's file is only read after a yes. */
@Composable
fun OfferedFile(uri: Uri, store: CalendarStore, screens: Screens) {
    val context = LocalContext.current
    val name = remember(uri) { nameOf(context, uri) }
    AlertDialog(
        { screens.offered = null }, containerColor = LocalTheme.current.elevated,
        title = { Text("Add this calendar?", style = ui(20, 600)) },
        text = { Text("Everything in $name is copied into Tokizora. You can undo it.", style = ui(15)) },
        confirmButton = {
            TextButton({
                screens.offered = null
                if (readIn(context, uri, store)) screens.tab = Tab.Day
            }, Modifier.testTag("offer-add")) { Text("Add") }
        },
        dismissButton = { TextButton({ screens.offered = null }) { Text("Cancel") } },
    )
}

private fun nameOf(context: Context, uri: Uri): String = try {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null }?.let { "“$it”" }
} catch (_: RuntimeException) {
    null // Whatever the other app's provider throws, the file can still be asked for.
} ?: "this file"

private fun readIn(context: Context, uri: Uri, store: CalendarStore): Boolean =
    readText(context, uri, store, MAX_IMPORT_BYTES)?.let(store::importIcs) ?: false

/** A file’s text, or null with the reason in a toast. [limit] bytes at most. */
internal fun readText(context: Context, uri: Uri, store: CalendarStore, limit: Int): String? {
    val bytes = try {
        context.contentResolver.openInputStream(uri)?.use { input ->
            val buffer = java.io.ByteArrayOutputStream()
            val chunk = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(chunk)
                if (read < 0) break
                buffer.write(chunk, 0, read)
                if (buffer.size() > limit) {
                    store.fail("That file is too big for a calendar.")
                    return null
                }
            }
            buffer.toByteArray()
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null // SecurityException and whatever else another app’s provider throws.
    }
    if (bytes == null) store.fail("That file couldn’t be opened.")
    return bytes?.decodeToString()
}

private fun save(context: Context, uri: Uri, file: IcsExport, store: CalendarStore) {
    try {
        // "wt" also shortens a longer file that is being replaced.
        val out = context.contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
        out.use { it.write(file.text.toByteArray()) }
        store.toast = CalendarStore.Toast("Saved ${file.count} ${if (file.count == 1) "item" else "items"}.")
    } catch (_: IOException) {
        store.fail("That file couldn’t be saved.")
    }
}

/** Offers the file to other apps. Only the app that is picked can read it. */
fun share(context: Context, file: IcsExport) {
    val folder = File(context.cacheDir, "export").apply { deleteRecursively(); mkdirs() }
    val target = File(folder, file.fileName).apply { writeText(file.text) }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", target)
    val send = Intent(Intent.ACTION_SEND).setType(MIME).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    send.clipData = ClipData.newRawUri(file.fileName, uri)
    try {
        context.startActivity(Intent.createChooser(send, null))
    } catch (_: ActivityNotFoundException) {
        // Nothing on this phone takes files.
    }
}
