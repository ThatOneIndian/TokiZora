@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package app.hoshizora.tokizora.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.OpenTime
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.durationText
import app.hoshizora.tokizora.core.hourLabel
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.delay

private val LENGTHS = listOf(15, 30, 45, 60, 90, 120).map { it to durationText(it) }
private val TRAVEL = listOf(0, 15, 30, 60).map { it to if (it == 0) "None" else durationText(it) }
private fun hours(hour12: Boolean) = listOf("Work hours" to (9 to 18), "Daytime" to (8 to 21), "Early to late" to (6 to 23)).map { (name, span) ->
    span to "$name ${hourRange(span.first, span.second, hour12)}"
}

private fun hourRange(from: Int, to: Int, hour12: Boolean) = "${hourLabel(from, hour12).removeSuffix(":00")}–${hourLabel(to, hour12).removeSuffix(":00")}"
private val REACH = listOf(7, 14, 30, 60)

/** Open times for a new event, also with somebody in another time zone. */
@Composable
fun FindTimeScreen(options: FindTimeOptions, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    var pickingZone by rememberSaveable { mutableStateOf(false) }
    val other = options.otherTz?.let(ZoneId::of)
    val times = remember(options, store.revision) { store.findTime(options) }
    fun change(next: FindTimeOptions) { screens.findTime = next }
    fun pick(time: OpenTime) {
        store.selectedDay = LocalDate.parse(time.date)
        screens.tab = Tab.Day
        screens.findTime = null
        val item = CalendarItem(Engine.newId(), timeMode = TimeMode.FixedUtc(time.startUtc, time.endUtc), buffers = options.buffers)
        screens.open(ItemDraft.of(item, isNew = true, zone = store.settings.viewZone))
    }
    if (pickingZone) {
        Box(Modifier.fillMaxSize().background(theme.sky)) {
            Scaffold(containerColor = theme.sky) { padding ->
                Box(Modifier.padding(padding)) {
                    ZonePicker("With someone in", "My time zone", options.otherTz, { pickingZone = false }) {
                        change(options.copy(otherTz = it))
                        pickingZone = false
                    }
                }
            }
        }
        return
    }
    BackHandler { screens.findTime = null }
    Scaffold(
        Modifier.fillMaxSize(), containerColor = theme.sky,
        topBar = {
            TopAppBar(
                { Text("Find a time", style = ui(18, 600)) },
                navigationIcon = { IconButton({ screens.findTime = null }) { Icon(Icons.Default.Close, "Close") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = theme.sky),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(16.dp)) {
            Card {
                Choice("How long", LENGTHS, options.durationMin) { change(options.copy(durationMin = it)) }
                Choice("Travel each way", TRAVEL, options.buffers.travelMin) { change(options.copy(buffers = Buffers(travelMin = it, recoveryMin = it))) }
                Choice("Between", hours(LocalHour12.current), options.earliestMin / 60 to options.latestMin / 60) { (from, to) -> change(options.copy(earliestMin = from * 60, latestMin = to * 60)) }
                Switching("Weekdays only", options.weekdaysOnly) { change(options.copy(weekdaysOnly = it)) }
                ValueRow("With someone in", other?.city ?: "My time zone") { pickingZone = true }
                if (other != null) Note("The hours apply in both places.")
            }
            if (times.isNotEmpty()) ShareTimes(times, options.otherTz, store)
            for ((day, group) in times.groupBy { it.date }) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.semantics(true) { heading() }, Arrangement.spacedBy(8.dp)) {
                        Text(LocalDate.parse(day).text("EEE, MMM d"), style = ui(15, 600, theme.textPrimary))
                        group[0].dayNote?.let { Text("✦ $it", style = ui(15, 500, theme.goldText), maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
                        for (time in group) TimeButton(time, other) { pick(time) }
                    }
                }
            }
            if (times.isEmpty()) {
                Text(
                    "Nothing open in the next ${options.days} days. Try longer hours or a shorter event.",
                    Modifier.fillMaxWidth().padding(16.dp), style = editorial(24, theme.textSecondary), textAlign = TextAlign.Center,
                )
            }
            REACH.firstOrNull { it > options.days }?.let { further ->
                TextButton({ change(options.copy(days = further)) }, Modifier.align(Alignment.CenterHorizontally)) { Text("Look $further days ahead", style = ui(16, 500, theme.goldText)) }
            }
        }
    }
}

/** The results as text, to paste or send; nothing is saved. The button says "Copied" itself, as the toast is not on this screen. */
@Composable
private fun ShareTimes(times: List<OpenTime>, otherTz: String?, store: CalendarStore) {
    val theme = LocalTheme.current
    val context = LocalContext.current
    var isCopied by remember { mutableStateOf(false) }
    LaunchedEffect(isCopied) {
        if (!isCopied) return@LaunchedEffect
        delay(2_000)
        isCopied = false
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        TextButton({
            val text = store.freeTimesText(times, otherTz) ?: return@TextButton store.fail("That couldn’t be copied.")
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Free times", text))
            isCopied = true
        }, Modifier.testTag("find-time-copy").semantics { liveRegion = LiveRegionMode.Polite }) {
            Text(if (isCopied) "Copied" else "Copy as text", style = ui(15, 500, theme.goldText))
        }
        TextButton({
            val text = store.freeTimesText(times, otherTz) ?: return@TextButton store.fail("That couldn’t be shared.")
            try {
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
            } catch (_: ActivityNotFoundException) {
                // Nothing on this phone takes text.
            }
        }, Modifier.testTag("find-time-share")) { Text("Share", style = ui(15, 500, theme.goldText)) }
    }
}

@Composable
private fun TimeButton(time: OpenTime, other: ZoneId?, pick: () -> Unit) {
    val theme = LocalTheme.current
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.clip(shape).background(theme.elevated).border(1.dp, theme.border, shape).clickable(role = Role.Button, onClick = pick)
            .testTag("find-time").heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        Arrangement.Center,
    ) {
        Text("${time.startLabel}–${time.endLabel}", style = ui(16, 600, theme.textPrimary))
        val there = time.other
        if (there != null && other != null) {
            val day = if (there.dayOffset == 0) "" else LocalDate.parse(there.date).text("EEE ")
            Text("$day${there.startLabel}–${there.endLabel} ${other.city}", style = ui(13, color = theme.textSecondary))
        }
    }
}
