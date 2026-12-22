package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.times
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

private val PILL = 24.dp

/** Pills that fit in `room` dp under the day number, keeping a line for "+2 more" only when something is left out. */
internal fun pillsShown(count: Int, room: Float, pill: Float, more: Float): Int =
    if (count * pill <= room) count else ((room - more) / pill).toInt().coerceIn(1, count)

/** A week of Month on a tablet: titles with their start times, each opening its own event, and trips that open their plan. */
@Composable
internal fun WideWeek(
    days: List<ProjectedDay>, month: LocalDate, chosen: LocalDate?, height: Dp, hasTimes: Boolean, store: CalendarStore, screens: Screens,
    sky: Map<LocalDate, SkyDay>, isNorth: Boolean, openDay: (LocalDate) -> Unit,
) {
    val theme = LocalTheme.current
    val ribbons = days.flatMap { it.contextRibbons }.distinctBy { it.id }
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val cell = (height - 5.dp - 24.dp * scale * ribbons.size).coerceAtLeast(96.dp)
    val room = cell - 38.dp
    HorizontalDivider(color = theme.border)
    Column(Modifier.padding(top = if (ribbons.isEmpty()) 0.dp else 4.dp), Arrangement.spacedBy(3.dp)) {
        for (ribbon in ribbons) {
            val covered = days.indices.filter { i -> days[i].contextRibbons.any { it.id == ribbon.id } }
            Ribbon(ribbon, covered.first(), covered.last(), size = 13) { screens.show(ribbon, store) }
        }
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = cell)) {
            for ((i, day) in days.withIndex()) {
                val date = LocalDate.parse(day.date)
                if (i > 0) VerticalDivider(color = theme.border)
                WideCell(day, date, room, hasTimes, date == chosen, store, screens, sky[date], isNorth, Modifier.weight(1f).fillMaxHeight().alpha(if (date.month == month.month) 1f else 0.45f), openDay)
            }
        }
    }
}

@Composable
private fun WideCell(
    day: ProjectedDay, date: LocalDate, room: Dp, hasTimes: Boolean, isChosen: Boolean, store: CalendarStore, screens: Screens, sky: SkyDay?, isNorth: Boolean,
    modifier: Modifier, openDay: (LocalDate) -> Unit,
) {
    val theme = LocalTheme.current
    val isToday = date == store.today
    val count = day.allDayItems.size + day.timedItems.size
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val shown = pillsShown(count, room.value, PILL.value * scale + 2, 20 * scale)
    val spoken = listOfNotNull(
        date.text("EEEE, MMMM d"), "today".takeIf { isToday }, Theme.busyWord(day.busyLevel), principalMoon(sky), noteCount(day.dayNotes.size),
        when (count) { 0 -> "nothing planned"; 1 -> "1 item"; else -> "$count items" },
    ).joinToString(", ")
    Column(
        modifier.background(if (store.settings.shadeBusyDays) theme.busyShade(day.busyLevel) else Color.Transparent)
            .then(if (isChosen) Modifier.border(1.5.dp, theme.gold.copy(alpha = 0.7f), RoundedCornerShape(6.dp)) else Modifier)
            // The pills keep their own taps and words; the rest of the cell is the day.
            .clickable(role = Role.Button) { openDay(date) }.semantics { contentDescription = spoken }.testTag("month-day")
            .padding(horizontal = 4.dp).padding(bottom = 4.dp),
        Arrangement.spacedBy(2.dp),
    ) {
        Row(Modifier.fillMaxWidth().height(32.dp).clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(28.dp).border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape), Alignment.Center) {
                Text(date.text("d"), style = ui(15, if (isToday) 700 else 500, if (isToday) theme.goldText else theme.textSecondary))
            }
            Spacer(Modifier.weight(1f))
            if (day.dayNotes.isNotEmpty()) NoteMark()
            if (sky != null && sky.moon.phase.isPrincipal) MoonDisc(sky.moon, isNorth, 12.dp, Modifier.padding(start = 4.dp, end = 2.dp))
        }
        for (item in day.allDayItems.take(shown)) Pill(item, null, false, theme.accent(item), item.markedTitle) { screens.show(item, store) }
        for (timed in day.timedItems.take((shown - day.allDayItems.size).coerceAtLeast(0))) {
            Pill(timed.item, timed.startLabel, hasTimes, theme.accent(timed), if (timed.busyOnly) "Busy" else timed.item.markedTitle, if (timed.busyOnly) null else ({ screens.edit(timed.item, store) }))
        }
        if (count > shown) Text("+${count - shown} more", Modifier.padding(start = 6.dp, top = 2.dp).clearAndSetSemantics { }, style = ui(12, 500, theme.goldText), maxLines = 1)
    }
}

@Composable
private fun Pill(item: CalendarItem, time: String?, isTimeShown: Boolean, color: Color, title: String, open: (() -> Unit)?) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = PILL).height(IntrinsicSize.Min).alpha(if (item.isCompleted) 0.6f else 1f).clip(RoundedCornerShape(5.dp))
            .background(color.copy(alpha = if (theme.isDark) 0.22f else 0.16f))
            .then(if (open == null) Modifier else Modifier.clickable(onClick = open))
            .spokenAs(listOfNotNull(title.removeSuffix(" ?"), time ?: "all day", "tentative".takeIf { item.isTentative }, "done".takeIf { item.isCompleted }).joinToString(", ")).testTag("month-item"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(3.dp).fillMaxHeight().background(color))
        if (time != null && isTimeShown) Text(time.replace(":00 ", " "), Modifier.padding(start = 5.dp), style = ui(12, color = theme.textSecondary), maxLines = 1, softWrap = false)
        Text(
            title, Modifier.padding(start = 5.dp, end = 2.dp), style = ui(12, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis,
            textDecoration = TextDecoration.LineThrough.takeIf { item.isCompleted },
        )
    }
}
