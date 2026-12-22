package app.hoshizora.tokizora.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.isHoliday
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

/** Pages either way from where the week opens. */
private const val MID = 5_000

/** Seven days when there is room for them, else three. */
fun weekDays(isWide: Boolean) = if (isWide) 7 else 3

/** Where the page that shows `day` begins: seven days start at the week's first day, fewer at the day itself. */
fun weekPageStart(day: LocalDate, count: Int, first: WeekStart) = if (count == 7) day.weekStart(first) else day

/** Pages go by as many days as there are on a page. */
fun weekPageStartAt(anchor: LocalDate, page: Int, count: Int): LocalDate = anchor.plusDays(page.toLong() * count)

fun weekPageShows(start: LocalDate, count: Int, day: LocalDate) = day >= start && day < start.plusDays(count.toLong())

/** Three days upright and seven when there is room: one timeline, one scroll, one hour gutter. */
@Composable
fun WeekScreen(store: CalendarStore, screens: Screens, hasPanel: Boolean = false) {
    val count = weekDays(LocalConfiguration.current.screenWidthDp >= 600)
    key(count) { CappedText(1.3f) { WeekPages(store, screens, count, hasPanel) } }
}

@Composable
private fun WeekPages(store: CalendarStore, screens: Screens, count: Int, hasPanel: Boolean) {
    val weekStart = store.weekStart
    fun startOf(day: LocalDate) = weekPageStart(day, count, weekStart)
    var anchor by remember { mutableStateOf(startOf(store.selectedDay)) }
    val pager = rememberPagerState(MID) { 2 * MID }
    var previous by remember { mutableIntStateOf(MID) }
    fun first(page: Int) = weekPageStartAt(anchor, page - MID, count)
    val scroll = rememberSaveable(saver = ScrollState.Saver) { ScrollState(0) }
    val isPlaced = rememberSaveable { mutableStateOf(false) }

    // A day chosen elsewhere (Today, Month, a search) that these pages do not show: begin again from it.
    LaunchedEffect(store.selectedDay, weekStart) {
        val shown = first(pager.currentPage)
        if (weekPageShows(shown, count, store.selectedDay) && shown == startOf(shown)) return@LaunchedEffect
        anchor = startOf(store.selectedDay)
        previous = MID
        pager.scrollToPage(MID)
    }
    // Swiping moves the chosen day by as many days as were paged, so it stays in view.
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { page ->
            val moved = page - previous
            previous = page
            if (moved != 0) store.selectedDay = store.selectedDay.plusDays(moved.toLong() * count)
        }
    }
    HorizontalPager(pager, Modifier.fillMaxSize(), beyondViewportPageCount = 0, key = { it }) { page ->
        WeekPage(first(page), count, store, screens, scroll, isPlaced, hasPanel)
    }
}

@Composable
private fun WeekPage(first: LocalDate, count: Int, store: CalendarStore, screens: Screens, scroll: ScrollState, isPlaced: MutableState<Boolean>, hasPanel: Boolean) {
    val theme = LocalTheme.current
    val metrics = GridMetrics.week()
    val days = store.range(first, first.plusDays(count - 1L), metrics.hour, metrics.seam)?.days
    if (days == null || days.size != count) {
        Text("These days can’t be shown.", Modifier.padding(32.dp).fillMaxWidth(), style = ui(15, color = theme.textSecondary), textAlign = TextAlign.Center)
        return
    }
    val density = LocalDensity.current
    LaunchedEffect(Unit) {
        if (isPlaced.value) return@LaunchedEffect
        val scale = GridScale(days.first().quietHours, metrics.hour)
        val minute = openingMinute(scale, if (days.any { it.date == store.today.toString() }) nowMinute(store.settings.viewZone) else null, days)
        scroll.scrollTo(with(density) { scale.y(minute).dp.roundToPx() })
        isPlaced.value = true
    }
    fun openDay(day: LocalDate) {
        // Beside the panel the first tap fills it and the second opens the day.
        if (!hasPanel || store.selectedDay == day) screens.tab = Tab.Day
        store.selectedDay = day
    }
    Column(Modifier.fillMaxSize()) {
        Names(days, metrics, store, ::openDay)
        AllDay(days, metrics, store, screens)
        HorizontalDivider(color = theme.border)
        Timeline(days, metrics, store, screens, scroll, Modifier.weight(1f))
    }
}

/** Day name and date above each column; a tap opens that day. */
@Composable
private fun Names(days: List<ProjectedDay>, metrics: GridMetrics, store: CalendarStore, open: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
        Spacer(Modifier.width(metrics.gutter))
        for (day in days) {
            val date = LocalDate.parse(day.date)
            val (isToday, isSelected) = (date == store.today) to (date == store.selectedDay)
            Column(
                Modifier.weight(1f).heightIn(min = 48.dp).clickable { open(date) }
                    .spokenAs(date.text("EEEE, MMMM d") + (if (isToday) ", today" else "") + (Theme.busyWord(day.busyLevel)?.let { ", $it" } ?: "") + (noteCount(day.dayNotes.size)?.let { ", $it" } ?: "")),
                Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(date.text("EEE"), style = ui(12, 500, if (isToday) theme.goldText else theme.textTertiary), maxLines = 1)
                    if (day.dayNotes.isNotEmpty()) NoteMark()
                }
                Box(
                    Modifier.size(34.dp).background(if (isSelected) theme.gold.copy(alpha = 0.16f) else Color.Transparent, CircleShape)
                        .border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape),
                    Alignment.Center,
                ) { Text(date.text("d"), style = ui(16, if (isToday || isSelected) 600 else 400, if (isToday) theme.goldText else theme.textPrimary)) }
            }
        }
    }
}

/** Trips as one bar across their days, and each day's all-day items under them. */
@Composable
private fun AllDay(days: List<ProjectedDay>, metrics: GridMetrics, store: CalendarStore, screens: Screens) {
    val trips = days.flatMap { it.contextRibbons }.distinctBy { it.id }
    if (trips.isEmpty() && days.all { it.allDayItems.isEmpty() }) return
    val theme = LocalTheme.current
    Column(Modifier.padding(start = metrics.gutter, end = metrics.edge, bottom = 6.dp), Arrangement.spacedBy(2.dp)) {
        for (trip in trips) {
            val covered = days.indices.filter { i -> days[i].contextRibbons.any { it.id == trip.id } }
            Row(Modifier.fillMaxWidth()) {
                if (covered.first() > 0) Spacer(Modifier.weight(covered.first().toFloat()))
                Text(
                    "✦ ${trip.shownTitle}", Modifier.weight(covered.size.toFloat()).heightIn(min = 32.dp).padding(horizontal = 1.dp).clip(RoundedCornerShape(6.dp))
                        .background(theme.gold.copy(alpha = 0.16f)).clickable { screens.show(trip, store) }.spokenAs("${trip.shownTitle}, trip")
                        .padding(horizontal = 6.dp, vertical = 6.dp),
                    style = ui(12, 500, theme.goldText), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (covered.last() < days.lastIndex) Spacer(Modifier.weight((days.lastIndex - covered.last()).toFloat()))
            }
        }
        // One drawer for the whole band: its button opens every day's rest.
        val band = days.first().date
        val isOpen = AllDayDrawers.isOpen(band)
        val splits = days.map { allDaySplit(it.allDayItems, isOpen) }
        val hidden = days.sumOf { allDaySplit(it.allDayItems, false).second }
        Row(Modifier.fillMaxWidth()) {
            for ((i, day) in days.withIndex()) Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                for (item in splits[i].first) AllDayChip(item) { screens.show(item, store) }
            }
        }
        if (hidden > 0) {
            Text(
                if (isOpen) "Show less" else "+$hidden more", Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { AllDayDrawers.toggle(band) }
                    .testTag("all-day-more").padding(horizontal = 6.dp, vertical = 14.dp),
                style = ui(12, 500, theme.goldText), maxLines = 1,
            )
        }
    }
}

@Composable
private fun AllDayChip(item: CalendarItem, open: () -> Unit) {
    val theme = LocalTheme.current
    Text(
        item.markedTitle, Modifier.fillMaxWidth().heightIn(min = 32.dp).padding(horizontal = 1.dp).clip(RoundedCornerShape(6.dp))
            .looked(bannerLook(item.isTentative), theme.accent(item), 6).copiesStrip(item.copies).clickable(onClick = open)
            .spokenAs(listOfNotNull(item.shownTitle, "tentative".takeIf { item.isTentative }, "all day", copiesNote(item.copies)?.replaceFirstChar { it.lowercase() }).joinToString(", ")).padding(horizontal = 6.dp, vertical = 6.dp),
        style = ui(12, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
}
