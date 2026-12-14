package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate
import kotlinx.coroutines.flow.drop

/** One page per day, 1900 to 2099. */
private val FIRST_DAY: LocalDate = LocalDate.of(1900, 1, 1)
private val PAGES = (LocalDate.of(2100, 1, 1).toEpochDay() - FIRST_DAY.toEpochDay()).toInt()
private fun page(day: LocalDate) = (day.toEpochDay() - FIRST_DAY.toEpochDay()).toInt().coerceIn(0, PAGES - 1)

/** One day at a time: week strip and swipeable timelines, under the calendar's shared title. */
@Composable
fun DayScreen(store: CalendarStore, screens: Screens) {
    val pager = rememberPagerState(page(store.selectedDay)) { PAGES }
    LaunchedEffect(store.selectedDay) {
        val target = page(store.selectedDay)
        if (pager.settledPage != target || pager.isScrollInProgress) pager.animateScrollToPage(target)
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.drop(1).collect { store.selectedDay = FIRST_DAY.plusDays(it.toLong()) }
    }
    Column(Modifier.fillMaxSize()) {
        CappedText(1.35f) {
            Column {
                WeekStrip(store)
                SkyLine(store)
            }
        }
        HorizontalDivider(color = LocalTheme.current.border)
        HorizontalPager(pager, Modifier.weight(1f)) { index ->
            CappedText(1.6f) { DayTimeline(FIRST_DAY.plusDays(index.toLong()), store, screens) }
        }
    }
}

@Composable
private fun WeekStrip(store: CalendarStore) {
    val theme = LocalTheme.current
    val first = store.selectedDay.weekStart(store.weekStart)
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp)) {
        for (i in 0L..6L) {
            val day = first.plusDays(i)
            val (isSelected, isToday) = (day == store.selectedDay) to (day == store.today)
            Column(
                Modifier.weight(1f).selectable(isSelected, onClick = { store.selectedDay = day })
                    .spokenAs(day.text("EEEE, MMMM d") + if (isToday) ", today" else ""),
                Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally,
            ) {
                Text(day.text("EEE"), style = ui(12, 500, theme.textTertiary))
                Box(
                    Modifier.size(38.dp).background(if (isSelected) theme.gold.copy(alpha = 0.16f) else Color.Transparent, CircleShape)
                        .border(1.5.dp, if (isSelected) theme.gold else Color.Transparent, CircleShape),
                    Alignment.Center,
                ) {
                    Text(day.text("d"), style = ui(17, if (isSelected || isToday) 600 else 400, if (isSelected || isToday) theme.goldText else theme.textPrimary))
                }
            }
        }
    }
}

/** One spoken label instead of the separate texts inside; the click and selection stay. */
fun Modifier.spokenAs(label: String) = semantics(mergeDescendants = true) { contentDescription = label }
