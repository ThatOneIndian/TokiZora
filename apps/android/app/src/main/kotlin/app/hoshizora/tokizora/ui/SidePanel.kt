package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.items
import java.time.LocalDate
import java.time.YearMonth

/**
 * Beside the calendar on a tablet: a small month to move around with (not next to Month itself), what the
 * chosen day holds (not next to Day itself), and what waits for this week.
 */
@Composable
fun SidePanel(store: CalendarStore, screens: Screens, modifier: Modifier) = CappedText(1.3f) {
    val theme = LocalTheme.current
    Column(
        modifier.background(theme.surface).verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 96.dp).testTag("side-panel"),
        Arrangement.spacedBy(12.dp),
    ) {
        if (screens.tab != Tab.Month) SmallMonth(store, isWeekMarked = screens.tab == Tab.Week)
        if (screens.tab != Tab.Day) ChosenDay(store, screens)
        ThisWeek(store, screens)
    }
}

@Composable
private fun ChosenDay(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val date = store.selectedDay
    val day = store.range(date, date)?.days?.firstOrNull() ?: return
    Column(Modifier.testTag("panel-day")) {
        AgendaDay(day, date == store.today, store, screens)
        TextButton({ screens.tab = Tab.Day }, Modifier.testTag("panel-open-day")) { Text("Open day", style = ui(14, 600, theme.goldText)) }
    }
}

@Composable
private fun ThisWeek(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val list = store.taskBuckets.items(TaskSection.ThisWeek)
    Column(Modifier.testTag("panel-todo"), Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("To do this week", Modifier.weight(1f).padding(start = 4.dp).semantics { heading() }, style = ui(15, 600, theme.textSecondary))
            IconButton({ screens.quickAddSection = TaskSection.ThisWeek; screens.quickAdd = "" }) { Icon(Icons.Default.Add, "Add to this week", tint = theme.goldText) }
        }
        if (list.isEmpty()) Text("Nothing waiting", Modifier.padding(start = 4.dp), style = ui(14, color = theme.textTertiary))
        for (item in list) Todo(item, TaskSection.ThisWeek, store, screens)
    }
}

/** A month of day numbers, shaded like Month. It follows the chosen day; its arrows only look around. */
@Composable
private fun SmallMonth(store: CalendarStore, isWeekMarked: Boolean) {
    val theme = LocalTheme.current
    val selected = store.selectedDay
    var month by remember(YearMonth.from(selected)) { mutableStateOf(YearMonth.from(selected)) }
    val weeks = store.month(month)?.days.orEmpty().chunked(7)
    val chosenWeek = selected.weekStart(store.weekStart)
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(month.atDay(1).text("MMMM yyyy"), Modifier.weight(1f).padding(start = 4.dp).semantics { heading() }.testTag("small-month-title"), style = editorial(22, theme.textPrimary), maxLines = 1)
            IconButton({ month = month.minusMonths(1) }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowLeft, "Look at the month before", tint = theme.goldText) }
            IconButton({ month = month.plusMonths(1) }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowRight, "Look at the month after", tint = theme.goldText) }
        }
        Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
            for (day in weeks.firstOrNull().orEmpty()) Box(Modifier.weight(1f), Alignment.Center) { Text(LocalDate.parse(day.date).text("EEEEE"), style = ui(12, 500, theme.textTertiary)) }
        }
        Spacer(Modifier.height(4.dp))
        for (week in weeks) {
            val isChosenWeek = isWeekMarked && LocalDate.parse(week.first().date) == chosenWeek
            Row(Modifier.fillMaxWidth().background(if (isChosenWeek) theme.gold.copy(alpha = 0.10f) else Color.Transparent, RoundedCornerShape(10.dp))) {
                for (day in week) {
                    val date = LocalDate.parse(day.date)
                    val (isSelected, isToday) = (date == selected) to (date == store.today)
                    val busy = Theme.busyWord(day.busyLevel).takeIf { store.settings.shadeBusyDays }
                    Box(
                        Modifier.weight(1f).heightIn(min = 40.dp).alpha(if (YearMonth.from(date) == month) 1f else 0.45f)
                            .selectable(isSelected, onClick = { store.selectedDay = date }).testTag("small-month-day")
                            .semantics(mergeDescendants = true) { contentDescription = listOfNotNull(date.text("EEEE, MMMM d"), "today".takeIf { isToday }, busy).joinToString(", ") },
                        Alignment.Center,
                    ) {
                        Box(
                            Modifier.size(34.dp).background(if (isSelected) theme.gold.copy(alpha = 0.22f) else if (store.settings.shadeBusyDays) theme.busyShade(day.busyLevel) else Color.Transparent, CircleShape)
                                .border(1.5.dp, if (isToday) theme.gold else Color.Transparent, CircleShape),
                            Alignment.Center,
                        ) { Text(date.text("d"), Modifier.clearAndSetSemantics { }, style = ui(14, if (isSelected || isToday) 600 else 400, if (isSelected || isToday) theme.goldText else theme.textPrimary)) }
                    }
                }
            }
        }
    }
}
