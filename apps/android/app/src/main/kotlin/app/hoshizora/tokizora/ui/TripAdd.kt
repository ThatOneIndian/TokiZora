@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore

/** Existing things that could belong to the trip, one tap each, and a way to make a new one. */
@Composable
fun AddToTrip(plan: TripPlan, store: CalendarStore, screens: Screens, back: () -> Unit) {
    val theme = LocalTheme.current
    var search by rememberSaveable { mutableStateOf("") }
    BackHandler(onBack = back)
    Scaffold(
        Modifier.fillMaxSize(), containerColor = theme.sky,
        topBar = {
            TopAppBar(
                { Text("Add to this trip", style = ui(18, 600)) },
                navigationIcon = { IconButton(back) { Icon(Icons.Default.Close, "Back") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = theme.sky),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding)) {
            Field(search, "Search", Modifier.padding(horizontal = 16.dp)) { search = it }
            LazyColumn(Modifier.fillMaxSize().testTag("trip-join-list")) {
                item {
                    Text(
                        "New…", Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable { back(); add(firstOpenDay(plan), store, screens, plan.item.id) }
                            .testTag("trip-join-new").padding(horizontal = 20.dp, vertical = 14.dp),
                        style = ui(16, 600, theme.goldText),
                    )
                }
                items(store.joinable(plan.item.id, search), key = { it.id }) { item ->
                    Column(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { store.save(item.copy(tripId = plan.item.id)) }.testTag("trip-join-item").padding(horizontal = 20.dp, vertical = 8.dp),
                    ) {
                        Text(item.shownTitle, style = ui(16, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(item.firstDay(store.settings.viewZone)?.text("EEE, MMM d").orEmpty(), style = ui(13, color = theme.textSecondary))
                    }
                }
            }
        }
    }
}

/** Copy, save or send the trip as text, the way the core words it. */
@Composable
fun ShareMenu(id: String, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val context = LocalContext.current
    var isOpen by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<String?>(null) }
    fun saved(uri: android.net.Uri?) {
        val text = pending ?: return
        pending = null
        if (uri != null && !write(context, uri, text)) store.fail("That file couldn’t be saved.")
    }
    val saveText = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { saved(it) }
    val saveMarkdown = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { saved(it) }
    Box {
        TextButton({ isOpen = true }, Modifier.testTag("trip-share")) { Text("Share", style = ui(16, 600, theme.goldText)) }
        DropdownMenu(isOpen, { isOpen = false }, containerColor = theme.surface) {
            @Composable fun entry(label: String, tag: String, isMarkdown: Boolean, use: (app.hoshizora.tokizora.core.TripText) -> Unit) = DropdownMenuItem(
                { Text(label, style = ui(16, color = theme.textPrimary)) },
                {
                    isOpen = false
                    store.tripText(id, isMarkdown)?.let(use) ?: store.fail("That couldn’t be made into text.")
                },
                Modifier.testTag(tag),
            )
            entry("Copy as text", "trip-copy", false) {
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Trip", it.text))
                screens.note = "Copied"
            }
            entry("Save as text…", "trip-save-text", false) { pending = it.text; saveText.launch(it.fileName) }
            entry("Save as Markdown…", "trip-save-markdown", true) { pending = it.text; saveMarkdown.launch(it.fileName) }
            entry("Share", "trip-send", false) {
                try {
                    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, it.text), null))
                } catch (_: ActivityNotFoundException) {
                    // Nothing on this phone takes text.
                }
            }
        }
    }
}
