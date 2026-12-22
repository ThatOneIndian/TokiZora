package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.times
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate
import java.time.YearMonth

/** One month at a glance, in whole weeks. Cells show real titles, never dots. The title and arrows are the calendar's own. */
@Composable
fun MonthScreen(store: CalendarStore, screens: Screens, month: LocalDate, hasPanel: Boolean, openDay: (LocalDate) -> Unit) = CappedText(1.15f) {
    val isWide = room() != Room.Phone
    val chosen = store.selectedDay.takeIf { hasPanel }
    val theme = LocalTheme.current
    val weeks = store.month(YearMonth.from(month))?.days.orEmpty().chunked(7)
    // One read for the whole month, not one per cell.
    val sky = weeks.firstOrNull()?.let { store.sky(LocalDate.parse(it.first().date), LocalDate.parse(weeks.last().last().date)) }.orEmpty()
    val isNorth = (store.skyCity?.lat ?: 0.0) >= 0
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 6.dp).clearAndSetSemantics { }) {
            for (day in weeks.firstOrNull().orEmpty()) Box(Modifier.weight(1f), Alignment.Center) { Text(LocalDate.parse(day.date).text("EEE"), Modifier.testTag("weekday"), style = ui(12, 500, theme.textTertiary), maxLines = 1) }
        }
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // The weeks share the screen; busy ones may need more, then the month scrolls.
            val height = (maxHeight / weeks.size.coerceAtLeast(1)).coerceAtLeast(96.dp)
            // The title keeps the room: times only where a column is wide enough for both.
            val hasTimes = maxWidth / 7 >= 110.dp
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for (week in weeks) {
                    if (isWide) WideWeek(week, month, chosen, height, hasTimes, store, screens, sky, isNorth, openDay)
                    else Week(week, month, store.today, height, store.settings.shadeBusyDays, sky, isNorth, openDay)
                }
            }
        }
    }
}

private val LINE = 20.dp

@Composable
private fun Week(days: List<ProjectedDay>, month: LocalDate, today: LocalDate, height: Dp, isShaded: Boolean, sky: Map<LocalDate, SkyDay>, isNorth: Boolean, openDay: (LocalDate) -> Unit) {
    val ribbons = days.flatMap { it.contextRibbons }.distinctBy { it.id }
    // What is left of the row after its ribbons, the day number and the "+2" line.
    val cell = height - 5.dp - LINE * ribbons.size
    val line = LINE * LocalDensity.current.fontScale.coerceAtLeast(1f)
    val visible = ((cell - 44.dp) / line).toInt().coerceAtLeast(2)
    HorizontalDivider(color = LocalTheme.current.border)
    Column(Modifier.padding(top = 4.dp), Arrangement.spacedBy(2.dp)) {
        for (ribbon in ribbons) {
            val covered = days.indices.filter { i -> days[i].contextRibbons.any { it.id == ribbon.id } }
            Ribbon(ribbon, covered.first(), covered.last())
        }
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = cell)) {
            for (day in days) {
                val date = LocalDate.parse(day.date)
                DayCell(day, date, date == today, visible, isShaded, sky[date], isNorth, Modifier.weight(1f).fillMaxHeight().alpha(if (date.month == month.month) 1f else 0.45f), openDay)
            }
        }
    }
}

@Composable
internal fun Ribbon(ribbon: CalendarItem, from: Int, to: Int, size: Int = 11, open: (() -> Unit)? = null) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth().then(if (open == null) Modifier.clearAndSetSemantics { } else Modifier)) {
        if (from > 0) Spacer(Modifier.weight(from.toFloat()))
        Text(
            "✦ ${ribbon.shownTitle}", Modifier.weight((to - from + 1).toFloat()).padding(horizontal = 2.dp)
                .background(theme.gold.copy(alpha = 0.16f), RoundedCornerShape(5.dp))
                .then(if (open == null) Modifier else Modifier.clickable(onClick = open).spokenAs("${ribbon.shownTitle}, trip").testTag("month-trip")).padding(horizontal = 6.dp, vertical = 2.dp),
            style = ui(size, 500, theme.goldText), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (to < 6) Spacer(Modifier.weight((6 - to).toFloat()))
    }
}

@Composable
private fun DayCell(day: ProjectedDay, date: LocalDate, isToday: Boolean, visible: Int, isShaded: Boolean, sky: SkyDay?, isNorth: Boolean, modifier: Modifier, openDay: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    val entries = day.allDayItems.map { it.markedTitle to theme.accent(it) } +
        day.timedItems.map { (if (it.busyOnly) "Busy" else it.item.markedTitle) to theme.accent(it) }
    val titles = day.contextRibbons.map { it.shownTitle } + entries.map { it.first }
    Column(
        modifier.padding(horizontal = 1.dp).clip(RoundedCornerShape(6.dp)).background(if (isShaded) theme.busyShade(day.busyLevel) else Color.Transparent)
            .clickable { openDay(date) }.clearAndSetSemantics {
            contentDescription = (listOf(date.text("EEEE, MMMM d")) + listOfNotNull(Theme.busyWord(day.busyLevel), principalMoon(sky), noteCount(day.dayNotes.size)) + titles.ifEmpty { listOf("nothing planned") }).joinToString(", ")
            testTag = "month-day"
            role = Role.Button
            onClick { openDay(date); true }
        }.padding(horizontal = 1.5.dp).padding(bottom = 4.dp),
        Arrangement.spacedBy(2.dp),
    ) {
        // The moon sits in the corner and takes no room from the number.
        Box(Modifier.fillMaxWidth().height(26.dp)) {
            Box(
                Modifier.align(Alignment.Center).size(26.dp).border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape),
                Alignment.Center,
            ) { Text(date.text("d"), style = ui(14, if (isToday) 700 else 400, if (isToday) theme.goldText else theme.textSecondary)) }
            if (sky != null && sky.moon.phase.isPrincipal) MoonDisc(sky.moon, isNorth, 10.dp, Modifier.align(Alignment.TopEnd).padding(top = 2.dp, end = 1.dp))
        }
        for ((title, color) in entries.take(visible)) {
            Row(
                Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(RoundedCornerShape(4.dp)).background(color.copy(alpha = if (theme.isDark) 0.22f else 0.16f)),
            ) {
                Spacer(Modifier.width(2.dp).fillMaxHeight().background(color))
                Text(title, Modifier.padding(start = 3.dp, end = 1.dp, top = 2.dp, bottom = 2.dp), style = ui(11, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (entries.size > visible) Text("+${entries.size - visible}", Modifier.padding(start = 5.dp), style = ui(11, 500, theme.textTertiary))
    }
}
