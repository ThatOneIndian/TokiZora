package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.InsightsRange
import java.time.LocalDate

/** How the time went: a week or a month, in plain sums. No goals, no scores. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InsightsScreen(store: CalendarStore, close: () -> Unit) = CappedText(1.3f) {
    val theme = LocalTheme.current
    var isWeek by rememberSaveable { mutableStateOf(true) }
    var around by rememberSaveable { mutableLongStateOf(store.today.toEpochDay()) }
    val range = InsightsRange.of(isWeek, LocalDate.ofEpochDay(around), store.weekStart)
    val insights = remember(range.start, range.end, store.revision) { store.insights(range.start, range.end) }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(theme.sky).statusBarsPadding()) {
        BackTitle("Insights", close)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                for ((i, week) in listOf(true, false).withIndex()) {
                    SegmentedButton(
                        isWeek == week, { isWeek = week }, SegmentedButtonDefaults.itemShape(i, 2), Modifier.testTag(if (week) "insights-week" else "insights-month"), icon = { },
                        colors = SegmentedButtonDefaults.colors(activeBorderColor = theme.gold, inactiveContainerColor = theme.elevated),
                    ) { Text(if (week) "Week" else "Month", style = ui(14, 500), maxLines = 1) }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton({ around = InsightsRange.moved(isWeek, range, -1, store.weekStart).start.toEpochDay() }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowLeft, "Earlier", tint = theme.goldText) }
                Text(
                    InsightsRange.title(isWeek, range), Modifier.weight(1f).semantics { heading() }.testTag("insights-title"),
                    style = ui(18, 600, theme.textPrimary), textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                val isLatest = InsightsRange.isCurrentOrLater(range, store.today)
                IconButton({ around = InsightsRange.moved(isWeek, range, 1, store.weekStart).start.toEpochDay() }, enabled = !isLatest) {
                    Icon(Icons.AutoMirrored.Default.KeyboardArrowRight, "Later", tint = if (isLatest) theme.textTertiary else theme.goldText)
                }
            }
            if (insights == null || insights.totalMin == 0) {
                Text("Nothing planned in this time.", Modifier.testTag("insights-empty"), style = ui(16, color = theme.textSecondary))
                return@Column
            }
            Column {
                Text(insights.totalLabel, Modifier.testTag("insights-total"), style = ui(40, 600, theme.goldText))
                if (insights.changeLabel.isNotEmpty()) Text(insights.changeLabel, style = ui(14, color = theme.textSecondary))
            }
            val most = insights.days.maxOf { it.minutes }.coerceAtLeast(1)
            Row(Modifier.fillMaxWidth().height(150.dp).testTag("insights-bars"), Arrangement.spacedBy(if (isWeek) 8.dp else 2.dp), Alignment.Bottom) {
                for (day in insights.days) {
                    val date = LocalDate.parse(day.date)
                    val isToday = date == store.today
                    Column(
                        Modifier.weight(1f).fillMaxHeight().semantics(mergeDescendants = true) { contentDescription = InsightsRange.spoken(date, day.label) },
                        Arrangement.Bottom, Alignment.CenterHorizontally,
                    ) {
                        Box(Modifier.fillMaxWidth().height(110.dp * (day.minutes.toFloat() / most)).background(theme.gold.copy(alpha = if (isToday) 1f else 0.6f), RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)))
                        // A month has no room for every day's name: the first day of each week of the month carries one.
                        val isNamed = isWeek || date.dayOfMonth % 7 == 1
                        Text(
                            if (isNamed) date.text(if (isWeek) "EEE" else "d") else "", Modifier.padding(top = 4.dp).wrapContentWidth(unbounded = true).clearAndSetSemantics { },
                            style = ui(11, if (isToday) 700 else 400, if (isToday) theme.goldText else theme.textTertiary), maxLines = 1, softWrap = false,
                        )
                    }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                for (calendar in insights.calendars) {
                    val color = (calendar.colorHex ?: theme.layerColors[calendar.calendarId])?.let(theme::accent) ?: theme.gold
                    // The core names a calendar it knows only from its items by its id; Calendars has its name.
                    val name = store.calendarNames[calendar.calendarId] ?: calendar.name
                    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "$name, ${calendar.label}" }) {
                        Row {
                            Text(name, Modifier.weight(1f), style = ui(16, color = theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(calendar.label, style = ui(15, color = theme.textSecondary), maxLines = 1)
                        }
                        Box(Modifier.padding(top = 4.dp).fillMaxWidth().height(4.dp).background(theme.surface, RoundedCornerShape(2.dp))) {
                            Box(Modifier.fillMaxWidth(calendar.share.toFloat().coerceIn(0f, 1f)).fillMaxHeight().background(color, RoundedCornerShape(2.dp)))
                        }
                    }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row { Text("Travel", Modifier.weight(1f), style = ui(16, color = theme.textPrimary)); Text(insights.travelLabel, style = ui(15, color = theme.textSecondary)) }
                Row { Text("Tasks done", Modifier.weight(1f), style = ui(16, color = theme.textPrimary)); Text(insights.tasksDone.toString(), style = ui(15, color = theme.textSecondary)) }
            }
        }
    }
}
