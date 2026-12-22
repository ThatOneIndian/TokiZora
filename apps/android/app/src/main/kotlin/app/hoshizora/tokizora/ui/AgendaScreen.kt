@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.times
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.awayText
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.TimedItem
import app.hoshizora.tokizora.core.isHoliday
import app.hoshizora.tokizora.core.isOutside
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.DayFeed
import app.hoshizora.tokizora.model.isEmpty
import app.hoshizora.tokizora.model.FeedRow
import java.time.LocalDate
import kotlinx.coroutines.launch

/**
 * Days from today on, a row each, longer as you scroll; past days above. Runs of empty days are one
 * line. `todayTaps` goes up when Today is tapped in the header.
 */
@Composable
fun AgendaScreen(store: CalendarStore, screens: Screens, todayTaps: Int, report: (AgendaPlace) -> Unit) {
    // A new day starts the list over.
    key(store.today) { Agenda(store, screens, todayTaps, report) }
}

@Composable
private fun Agenda(store: CalendarStore, screens: Screens, todayTaps: Int, report: (AgendaPlace) -> Unit) {
    val theme = LocalTheme.current
    val today = store.today
    fun load(range: ClosedRange<LocalDate>) = store.range(range.start, range.endInclusive)?.days.orEmpty()
    var feed by remember { mutableStateOf(DayFeed(load(DayFeed.opening(today)))) }
    val rows = remember(feed, today) { feed.rows(today) }
    fun todayIndex() = rows.indexOfFirst { it is FeedRow.Day && it.from == today }.coerceAtLeast(0)
    val list = rememberLazyListState(todayIndex())
    val scope = rememberCoroutineScope()
    var isRefreshing by remember { mutableStateOf(false) }
    val pull = rememberPullToRefreshState()

    // After every change the same days are read again; rows keep their keys, so the list stays where it is.
    LaunchedEffect(store.revision) {
        val fresh = load(feed.first..feed.last)
        if (fresh.size == feed.days.size) feed = feed.reloaded(fresh)
    }
    val isNearEnd by remember { derivedStateOf { (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - 4 } }
    val isNearStart by remember { derivedStateOf { list.firstVisibleItemIndex <= 3 } }
    LaunchedEffect(isNearEnd, feed) {
        if (isNearEnd && feed.hasAfter) feed = feed.after(load(feed.nextAfter))
    }
    LaunchedEffect(isNearStart, feed) {
        if (isNearStart && feed.hasBefore) feed = feed.before(load(feed.nextBefore))
    }
    LaunchedEffect(todayTaps) { if (todayTaps > 0) list.animateScrollToItem(todayIndex()) }
    LaunchedEffect(list, rows) {
        snapshotFlow { list.firstVisibleItemIndex to list.layoutInfo.visibleItemsInfo.map { it.index } }.collect { (first, visible) ->
            val top = rows.getOrNull(first)?.from ?: today
            report(AgendaPlace(top, visible.any { rows.getOrNull(it)?.let { row -> row is FeedRow.Day && row.from == today } == true }))
        }
    }

    PullToRefreshBox(
        isRefreshing, onRefresh = {
            isRefreshing = true
            scope.launch {
                list.animateScrollToItem(todayIndex())
                isRefreshing = false
            }
        },
        Modifier.fillMaxSize(),
        state = pull,
        indicator = { PullToRefreshDefaults.Indicator(pull, isRefreshing, Modifier.align(Alignment.TopCenter), containerColor = theme.elevated, color = theme.goldText) },
    ) {
        LazyColumn(Modifier.fillMaxSize().testTag("agenda"), list, PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 96.dp)) {
            items(rows, key = { it.key(feed) }) { row ->
                when (row) {
                    is FeedRow.Day -> AgendaDay(row.day, row.from == today, store, screens)
                    is FeedRow.Quiet -> QuietRun(row)
                }
            }
        }
    }
}

/** Stable while a list grows: a run keeps its first day when it grows downward and its last when upward. */
private fun FeedRow.key(feed: DayFeed): String = when (this) {
    is FeedRow.Day -> from.toString()
    is FeedRow.Quiet -> if (to == feed.last) "quiet-from-$from" else "quiet-to-$to"
}

@Composable
private fun QuietRun(run: FeedRow.Quiet) {
    val theme = LocalTheme.current
    val range = if (run.from == run.to) run.from.text("MMM d") else "${run.from.text("MMM d")} – ${run.to.text("MMM d")}"
    Text("Nothing planned · $range", Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 14.dp, horizontal = 4.dp), style = ui(14, color = theme.textTertiary))
}

@Composable
internal fun AgendaDay(day: ProjectedDay, isToday: Boolean, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val date = LocalDate.parse(day.date)
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(4.dp)) {
        Text(
            (if (isToday) "Today · " else "") + date.text("EEEE, MMMM d"), Modifier.padding(start = 4.dp, bottom = 2.dp).semantics { heading() },
            style = ui(15, 600, if (isToday) theme.goldText else theme.textSecondary),
        )
        AgendaNotes(day.dayNotes) { store.selectedDay = date; screens.tab = Tab.Day }
        if (day.isEmpty) Text("Nothing planned", Modifier.padding(start = 4.dp, top = 2.dp, bottom = 8.dp), style = ui(14, color = theme.textTertiary))
        for (trip in day.contextRibbons) AllDayRow(trip, isTrip = true, trip.awayText(store.today, store.settings.viewZone)) { screens.show(trip, store) }
        for (item in day.allDayItems) AllDayRow(item, isTrip = false) { screens.show(item, store) }
        for (timed in day.timedItems) TimedRow(timed, store, screens)
    }
}

@Composable
private fun AllDayRow(item: CalendarItem, isTrip: Boolean, away: String? = null, open: () -> Unit) {
    val theme = LocalTheme.current
    val color = if (isTrip) theme.gold else theme.accent(item)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).looked(bannerLook(item.isTentative), color, 10).copiesStrip(item.copies).clickable(onClick = open)
            .spokenAs(listOf(item.shownTitle, "tentative".takeIf { item.isTentative }, away, item.notes.takeIf { item.isHoliday }, if (isTrip) "trip" else "all day", copiesNote(item.copies)?.replaceFirstChar { it.lowercase() }).filter { !it.isNullOrBlank() }.joinToString(", ")),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
            Text((if (isTrip) "✦ " else "") + item.markedTitle + (if (away == null) "" else " · $away"), style = ui(14, 500, if (isTrip) theme.goldText else theme.textPrimary), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (item.isHoliday && item.notes.isNotBlank()) Text(item.notes, style = ui(12, color = theme.textSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun TimedRow(timed: TimedItem, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val item = timed.item
    val color = theme.accent(timed)
    val title = if (timed.busyOnly) "Busy" else item.markedTitle
    val place = item.location.takeIf { it.isNotEmpty() && !timed.busyOnly }
    val isTask = item.kind == ItemKind.Task
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).alpha(if (item.isCompleted) 0.6f else 1f).clip(RoundedCornerShape(10.dp)).background(theme.elevated).then(if (item.isTentative) Modifier.looked(CardLook(0f, true), color, 10) else Modifier).copiesStrip(item.copies),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).heightIn(min = 56.dp).clickable(enabled = !timed.busyOnly) { screens.edit(item, store) }
                .spokenAs(listOfNotNull(title.removeSuffix(" ?"), timed.zoneLabel ?: "${timed.startLabel} to ${timed.endLabel}", place, "tentative".takeIf { item.isTentative }, "done".takeIf { item.isCompleted }, copiesNote(item.copies)?.replaceFirstChar { it.lowercase() }).joinToString(", ")),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Spacer(Modifier.width(4.dp).fillMaxHeight().background(color))
            Column(Modifier.width((if (LocalHour12.current) 80.dp else 58.dp) * LocalDensity.current.fontScale.coerceAtLeast(1f)).padding(start = 10.dp)) {
                Text(timed.startLabel, style = ui(13, 600, theme.textPrimary), maxLines = 1)
                if (timed.zoneLabel == null) Text(timed.endLabel, style = ui(12, color = theme.textTertiary), maxLines = 1)
            }
            Column(Modifier.weight(1f).padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 8.dp)) {
                Text(
                    title, style = ui(15, 500, theme.textPrimary), maxLines = 2, overflow = TextOverflow.Ellipsis,
                    textDecoration = TextDecoration.LineThrough.takeIf { item.isCompleted },
                )
                timed.zoneLabel?.let { Text(it, style = ui(13, color = theme.textSecondary), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                if (place != null) Text(place, style = ui(13, color = theme.textSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (isTask && !item.isOutside) DoneButton(item.isCompleted, title) { store.toggleDone(item) }
    }
}
