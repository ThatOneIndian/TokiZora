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
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate
import java.time.YearMonth

/** One month at a glance, in whole weeks. Cells show real titles, never dots. */
@Composable
fun MonthScreen(store: CalendarStore, openDay: (LocalDate) -> Unit) = CappedText(1.15f) {
    val theme = LocalTheme.current
    /** Months away from this one. */
    var offset by rememberSaveable { mutableLongStateOf(0) }
    val month = store.today.withDayOfMonth(1).plusMonths(offset)
    val weeks = store.month(YearMonth.from(month))?.days.orEmpty().chunked(7)
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                month.text("MMMM yyyy"), Modifier.weight(1f).semantics { heading() }.testTag("month-title"),
                style = editorial(30, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            if (offset != 0L) TextButton({ offset = 0 }) { Text("Today", style = ui(15, 600, theme.goldText)) }
            IconButton({ offset-- }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowLeft, "Previous month", tint = theme.goldText) }
            IconButton({ offset++ }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowRight, "Next month", tint = theme.goldText) }
        }
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp).clearAndSetSemantics { }) {
            for (day in weeks.firstOrNull().orEmpty()) Box(Modifier.weight(1f), Alignment.Center) { Text(LocalDate.parse(day.date).text("EEE"), Modifier.testTag("weekday"), style = ui(12, 500, theme.textTertiary), maxLines = 1) }
        }
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // The weeks share the screen; busy ones may need more, then the month scrolls.
            val height = (maxHeight / weeks.size.coerceAtLeast(1)).coerceAtLeast(96.dp)
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for (week in weeks) Week(week, month, store.today, height, store.settings.shadeBusyDays, openDay)
            }
        }
    }
}

private val LINE = 20.dp

@Composable
private fun Week(days: List<ProjectedDay>, month: LocalDate, today: LocalDate, height: Dp, isShaded: Boolean, openDay: (LocalDate) -> Unit) {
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
                DayCell(day, date, date == today, visible, isShaded, Modifier.weight(1f).fillMaxHeight().alpha(if (date.month == month.month) 1f else 0.45f), openDay)
            }
        }
    }
}

@Composable
private fun Ribbon(ribbon: CalendarItem, from: Int, to: Int) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
        if (from > 0) Spacer(Modifier.weight(from.toFloat()))
        Text(
            "✦ ${ribbon.shownTitle}", Modifier.weight((to - from + 1).toFloat()).padding(horizontal = 2.dp)
                .background(theme.gold.copy(alpha = 0.16f), RoundedCornerShape(5.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
            style = ui(11, 500, theme.goldText), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (to < 6) Spacer(Modifier.weight((6 - to).toFloat()))
    }
}

@Composable
private fun DayCell(day: ProjectedDay, date: LocalDate, isToday: Boolean, visible: Int, isShaded: Boolean, modifier: Modifier, openDay: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    val entries = day.allDayItems.map { it.shownTitle to theme.accent(it) } +
        day.timedItems.map { (if (it.busyOnly) "Busy" else it.item.shownTitle) to theme.accent(it) }
    val titles = day.contextRibbons.map { it.shownTitle } + entries.map { it.first }
    Column(
        modifier.padding(horizontal = 1.dp).clip(RoundedCornerShape(6.dp)).background(if (isShaded) theme.busyShade(day.busyLevel) else Color.Transparent)
            .clickable { openDay(date) }.clearAndSetSemantics {
            contentDescription = (listOf(date.text("EEEE, MMMM d")) + listOfNotNull(Theme.busyWord(day.busyLevel)) + titles.ifEmpty { listOf("nothing planned") }).joinToString(", ")
            testTag = "month-day"
            role = Role.Button
            onClick { openDay(date); true }
        }.padding(horizontal = 1.5.dp).padding(bottom = 4.dp),
        Arrangement.spacedBy(2.dp),
    ) {
        Box(
            Modifier.align(Alignment.CenterHorizontally).size(26.dp).border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape),
            Alignment.Center,
        ) { Text(date.text("d"), style = ui(14, if (isToday) 700 else 400, if (isToday) theme.goldText else theme.textSecondary)) }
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
