@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import java.time.LocalDate

private fun dayText(date: String) = LocalDate.parse(date).text("EEE, MMM d")

/** A trip as a plan by day, where things can be added to each one. */
@Composable
fun TripScreen(id: String, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val plan = store.tripPlan(id)
    if (plan == null) {
        LaunchedEffect(id) { screens.trip = null } // Deleted from here.
        return
    }
    var isAdding by rememberSaveable { mutableStateOf(false) }
    if (isAdding) return AddToTrip(plan, store, screens) { isAdding = false }
    BackHandler { screens.trip = null }
    Scaffold(
        Modifier.fillMaxSize(), containerColor = theme.sky,
        topBar = {
            TopAppBar(
                { Text("Plan", style = ui(18, 600)) },
                navigationIcon = { IconButton({ screens.trip = null }) { Icon(Icons.Default.Close, "Close") } },
                actions = {
                    ShareMenu(plan.item.id, store, screens)
                    TextButton({ screens.edit(plan.item, store) }, Modifier.testTag("trip-edit")) { Text("Edit", style = ui(16, 600, theme.goldText)) }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = theme.sky),
            )
        },
    ) { padding ->
        LazyColumn(Modifier.padding(padding), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(plan.item.shownTitle, Modifier.semantics { heading() }, style = editorial(34, theme.textPrimary))
                    Text("${dayText(plan.startDate)} – ${dayText(plan.endDate)}", style = ui(15, color = theme.goldText))
                    for (line in listOf(plan.summary, plan.item.location, plan.item.notes)) {
                        if (line.isNotEmpty()) Text(line, style = ui(15, color = theme.textSecondary))
                    }
                }
            }
            item {
                TextButton({ isAdding = true }, Modifier.heightIn(min = 48.dp).testTag("trip-add-to"), contentPadding = PaddingValues()) {
                    Text("Add to this trip", style = ui(16, 600, theme.goldText))
                }
            }
            for (day in plan.days) day(day, store, screens)
            if (plan.outside.isNotEmpty()) {
                item { Text("Before and after", Modifier.padding(top = 16.dp).semantics { heading() }, style = ui(15, 600, theme.textSecondary)) }
                items(plan.outside) { Entry(it, outsideDate = it.until?.let(::dayText)) { screens.edit(it.item, store) } }
            }
        }
    }
}

private fun LazyListScope.day(day: TripPlan.Day, store: CalendarStore, screens: Screens) {
    item(day.date) {
        val theme = LocalTheme.current
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).heightIn(min = 48.dp).clickable(onClickLabel = "Show on the calendar") {
                    store.selectedDay = LocalDate.parse(day.date)
                    screens.tab = Tab.Day
                    screens.trip = null
                }.semantics(mergeDescendants = true) { heading() },
                Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
            ) {
                Text("Day ${day.number}", style = ui(15, 600, theme.textPrimary))
                Text(dayText(day.date) + if (day.isToday) " · Today" else "", style = ui(15, 500, if (day.isToday) theme.goldText else theme.textSecondary))
            }
            TextButton({ add(day.date, store, screens) }, Modifier.testTag("trip-add-${day.number}").semantics { contentDescription = "Add something on day ${day.number}" }) {
                Text("Add", style = ui(15, 600, theme.goldText))
            }
        }
    }
    if (day.stays.isNotEmpty()) item("stays-${day.date}") {
        val theme = LocalTheme.current
        Column(Modifier.fillMaxWidth().testTag("trip-stays")) {
            for (stay in day.stays) Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { screens.edit(stay, store) }.spokenAs("Stay, ${stay.shownTitle}"),
                Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
            ) {
                Spacer(Modifier.width(2.dp).height(18.dp).background(theme.teal))
                Text(stay.shownTitle, style = ui(14, color = theme.textSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
    if (day.entries.isEmpty()) item { Text("Nothing planned yet", style = ui(14, color = LocalTheme.current.textTertiary)) }
    items(day.entries) { Entry(it) { screens.edit(it.item, store) } }
}

@Composable
private fun Entry(entry: TripPlan.Entry, outsideDate: String? = null, open: () -> Unit) {
    val theme = LocalTheme.current
    val clock = entry.zoneLabel ?: if (entry.startLabel == null) "All day" else "${entry.startLabel}–${entry.endLabel}"
    val time = if (outsideDate != null) "$outsideDate · $clock" else clock + entry.until?.let { ", until ${dayText(it)}" }.orEmpty()
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).height(IntrinsicSize.Min).clip(RoundedCornerShape(14.dp)).background(theme.elevated)
            .clickable(onClick = open).testTag("trip-entry").padding(horizontal = 12.dp, vertical = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(4.dp).fillMaxHeight().background(theme.accent(entry.item), CircleShape))
        Column(Modifier.weight(1f)) {
            Text(
                entry.item.markedTitle, style = ui(16, 600, theme.textPrimary), maxLines = 2, overflow = TextOverflow.Ellipsis,
                textDecoration = TextDecoration.LineThrough.takeIf { entry.item.isCompleted },
            )
            Text(listOf(time, entry.item.location).filter { it.isNotEmpty() }.joinToString(" · "), style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Ten in the morning, ready to change. */
internal fun add(date: String, store: CalendarStore, screens: Screens, tripId: String? = null) {
    val zone = store.settings.viewZone
    val start = LocalDate.parse(date).atTime(10, 0).atZone(zone).toInstant()
    val item = CalendarItem(Engine.newId(), tripId = tripId, timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(3600).toString()))
    screens.open(ItemDraft.of(item, isNew = true, zone = zone))
}
