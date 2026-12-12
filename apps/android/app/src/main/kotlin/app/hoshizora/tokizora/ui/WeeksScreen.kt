package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

private const val VISIBLE = 4

/** Four weeks at a glance. Cells show real titles, never dots. */
@Composable
fun WeeksScreen(store: CalendarStore, openDay: (LocalDate) -> Unit) = CappedText(1.15f) {
    val theme = LocalTheme.current
    var weeks by rememberSaveable { mutableLongStateOf(0) }
    val first = store.today.weekStart().plusWeeks(weeks)
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                first.plusDays(7).text("MMMM yyyy"), Modifier.weight(1f).semantics { heading() },
                style = editorial(30, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            if (weeks != 0L) TextButton({ weeks = 0 }) { Text("Today", style = ui(15, 600, theme.goldText)) }
            IconButton({ weeks-- }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowLeft, "Earlier week", tint = theme.goldText) }
            IconButton({ weeks++ }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowRight, "Later week", tint = theme.goldText) }
        }
        Row(Modifier.fillMaxWidth().padding(bottom = 6.dp).clearAndSetSemantics { }) {
            for (i in 0L..6L) Box(Modifier.weight(1f), Alignment.Center) { Text(first.plusDays(i).text("EEE"), style = ui(12, 500, theme.textTertiary)) }
        }
        val days = store.range(first, first.plusDays(27))?.days.orEmpty()
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 88.dp)) {
            days.chunked(7).forEach { Week(it, store.today, openDay) }
        }
    }
}

@Composable
private fun Week(days: List<ProjectedDay>, today: LocalDate, openDay: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    HorizontalDivider(color = theme.border)
    Column(Modifier.padding(top = 4.dp), Arrangement.spacedBy(2.dp)) {
        for (ribbon in days.flatMap { it.contextRibbons }.distinctBy { it.id }) {
            val covered = days.indices.filter { i -> days[i].contextRibbons.any { it.id == ribbon.id } }
            Ribbon(ribbon, covered.first(), covered.last())
        }
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = 130.dp)) {
            for (day in days) DayCell(day, today, Modifier.weight(1f).fillMaxHeight(), openDay)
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
private fun DayCell(day: ProjectedDay, today: LocalDate, modifier: Modifier, openDay: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    val date = LocalDate.parse(day.date)
    val isToday = date == today
    val entries = day.allDayItems.map { it.shownTitle to theme.accent(it) } +
        day.timedItems.map { (if (it.busyOnly) "Busy" else it.item.shownTitle) to theme.accent(it) }
    val titles = day.contextRibbons.map { it.shownTitle } + entries.map { it.first }
    Column(
        modifier.clickable { openDay(date) }.clearAndSetSemantics {
            contentDescription = "${date.text("EEEE, MMMM d")}, ${titles.ifEmpty { listOf("nothing planned") }.joinToString(", ")}"
            role = Role.Button
            onClick { openDay(date); true }
        }.padding(horizontal = 1.5.dp).padding(bottom = 4.dp),
        Arrangement.spacedBy(2.dp),
    ) {
        Box(
            Modifier.align(Alignment.CenterHorizontally).size(26.dp).border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape),
            Alignment.Center,
        ) { Text(date.text("d"), style = ui(14, if (isToday) 700 else 400, if (isToday) theme.goldText else theme.textSecondary)) }
        for ((title, color) in entries.take(VISIBLE)) {
            Row(
                Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(RoundedCornerShape(4.dp)).background(color.copy(alpha = if (theme.isDark) 0.22f else 0.16f)),
            ) {
                Spacer(Modifier.width(2.dp).fillMaxHeight().background(color))
                Text(title, Modifier.padding(start = 3.dp, end = 1.dp, top = 2.dp, bottom = 2.dp), style = ui(11, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (entries.size > VISIBLE) Text("+${entries.size - VISIBLE}", Modifier.padding(start = 5.dp), style = ui(11, 500, theme.textTertiary))
    }
}
