package app.hoshizora.tokizora.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.Canvas
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalConfiguration
import app.hoshizora.tokizora.core.YearPlan
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.YearLayout
import java.time.LocalDate
import java.time.YearMonth

/** Twelve small months in one scrolling list. Each month is one picture; taps are worked out from where they land. */
@Composable
fun YearScreen(store: CalendarStore, screens: Screens, year: Int, todayTaps: Int, openMonth: (YearMonth) -> Unit, openDay: (LocalDate) -> Unit) = CappedText(1.3f) {
    val theme = LocalTheme.current
    val plan = remember(year, screens.yearCalendars, store.revision) { store.year(year, screens.yearCalendars) }
    val across = YearLayout.across(LocalConfiguration.current.screenWidthDp)
    val rows = (1..12).map { YearMonth.of(year, it) }.chunked(across)
    val thisMonth = store.today.let { if (it.year == year) YearMonth.from(it) else null }
    val list = rememberLazyListState(rows.indexOfFirst { thisMonth in it }.coerceAtLeast(0))
    LaunchedEffect(todayTaps) { if (todayTaps > 0) list.animateScrollToItem(rows.indexOfFirst { thisMonth in it }.coerceAtLeast(0)) }
    val opened = remember(year) { mutableStateListOf<Int>() }
    if (plan == null) return@CappedText
    val days = remember(plan) { plan.days.associateBy { LocalDate.parse(it.date) } }
    LazyColumn(Modifier.fillMaxSize().testTag("year-list"), list, contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 96.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        items(rows) { row ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(14.dp)) {
                for (month in row) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                        Text(
                            month.atDay(1).text("MMMM"),
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { openMonth(month) }.semantics { heading() }.padding(top = 12.dp).testTag("year-month-${month.monthValue}"),
                            style = editorial(20, if (month == thisMonth) theme.goldText else theme.textPrimary), maxLines = 1,
                        )
                        MonthPicture(store, month, plan, days, openDay)
                        val marks = YearLayout.marks(plan.marks, month, month.monthValue in opened)
                        for (line in marks.lines) {
                            Text(line.text, Modifier.fillMaxWidth(), style = ui(12, if (line.isUrgent) 600 else 400, theme.textSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (marks.more > 0) {
                            Text(
                                "+${marks.more} more", Modifier.heightIn(min = 48.dp).clickable { opened += month.monthValue }.padding(top = 8.dp),
                                style = ui(12, 500, theme.goldText),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MonthPicture(store: CalendarStore, month: YearMonth, plan: YearPlan, days: Map<LocalDate, YearPlan.Day>, openDay: (LocalDate) -> Unit) {
    val theme = LocalTheme.current
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val weeks = remember(month, store.weekStart) { YearLayout.weeks(month, store.weekStart) }
    val bars = remember(weeks, plan) { weeks.map { YearLayout.bars(it, plan.bars) } }
    val initials = remember(store.weekStart) { (0..6).map { store.weekStart.day.plus(it.toLong()).getDisplayName(java.time.format.TextStyle.NARROW, java.util.Locale.getDefault()) } }
    val isShaded = store.settings.shadeBusyDays
    val numberHeight = with(density) { 12.sp.toDp() } + 8.dp
    val headHeight = with(density) { 11.sp.toDp() } + 6.dp
    val laneHeight = 6.dp
    val moreHeight = with(density) { 10.sp.toDp() } + 2.dp
    val heights = bars.map { numberHeight + laneHeight * it.lanes + (if (it.hidden > 0) moreHeight else 0.dp) }
    val total = headHeight + heights.fold(0.dp) { sum, h -> sum + h }
    val today = store.today
    val summary = remember(month, days, plan) { YearLayout.summary(month, days, plan.bars) }
    val actions = days.filterKeys { YearMonth.from(it) == month }.filter { it.value.busyLevel > 0 || it.value.holiday != null }.map { (date, _) ->
        CustomAccessibilityAction("Open ${date.text("MMMM d")}") { openDay(date); true }
    }
    Canvas(
        Modifier.fillMaxWidth().height(total)
            .semantics { contentDescription = "${month.atDay(1).text("MMMM")}: $summary"; customActions = actions }
            .pointerInput(weeks, heights, density) {
                detectTapGestures { at ->
                    var top = headHeight.toPx()
                    for ((row, week) in weeks.withIndex()) {
                        val bottom = top + heights[row].toPx()
                        if (at.y in top..bottom) {
                            week.getOrNull((at.x / (size.width / 7f)).toInt())?.let { openDay(it) }
                            return@detectTapGestures
                        }
                        top = bottom
                    }
                }
            },
    ) {
        val cell = size.width / 7f
        val small = ui(11, 500, theme.textTertiary)
        for (i in 0..6) {
            val laid = measurer.measure(initials[i], small)
            drawText(laid, topLeft = Offset(i * cell + (cell - laid.size.width) / 2f, 2.dp.toPx()))
        }
        var top = headHeight.toPx()
        for ((row, week) in weeks.withIndex()) {
            val numberPx = numberHeight.toPx()
            for ((col, date) in week.withIndex()) {
                if (date == null) continue
                val day = days[date]
                val x = col * cell
                if (isShaded && day != null) drawRect(theme.busyShade(day.busyLevel), Offset(x, top), Size(cell, numberPx))
                val isToday = date == today
                val isHoliday = day?.holiday != null
                val color = if (isToday) theme.goldText else if (isHoliday) theme.rose else theme.textSecondary
                val laid = measurer.measure(date.dayOfMonth.toString(), ui(12, if (isToday || isHoliday) 700 else 400, color))
                if (isToday) drawCircle(theme.gold, minOf(cell, numberPx) / 2f - 1.dp.toPx(), Offset(x + cell / 2f, top + numberPx / 2f), style = Stroke(1.5.dp.toPx()))
                drawText(laid, topLeft = Offset(x + (cell - laid.size.width) / 2f, top + (numberPx - laid.size.height) / 2f))
            }
            for (segment in bars[row].segments) {
                val bar = segment.bar
                val color = if (bar.isTrip) theme.gold else bar.colorHex?.let { theme.accent(it) } ?: theme.blue
                drawRoundRect(
                    color, Offset(segment.from * cell + 1.dp.toPx(), top + numberPx + bar.lane * laneHeight.toPx() + 1.dp.toPx()),
                    Size((segment.to - segment.from + 1) * cell - 2.dp.toPx(), 4.dp.toPx()), CornerRadius(2.dp.toPx()),
                )
            }
            if (bars[row].hidden > 0) {
                val laid = measurer.measure("+${bars[row].hidden}", ui(10, 500, theme.textTertiary))
                drawText(laid, topLeft = Offset(size.width - laid.size.width, top + numberPx + laneHeight.toPx() * bars[row].lanes))
            }
            top += heights[row].toPx()
        }
    }
}

/** Which calendars the year shows: all of them until one is unticked. The last one can't be. */
@Composable
fun YearFilter(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    var isOpen by remember { mutableStateOf(false) }
    val rows = store.calendars
    val all = rows.map { it.layer.id }.toSet()
    val shown = screens.yearCalendars ?: all
    androidx.compose.foundation.layout.Box {
        IconButton({ isOpen = true }, Modifier.testTag("year-filter")) {
            Icon(Icons.Default.DateRange, "Calendars shown", tint = if (screens.yearCalendars == null) theme.textSecondary else theme.goldText)
        }
        DropdownMenu(isOpen, { isOpen = false }, containerColor = theme.elevated) {
            for (row in rows) {
                val id = row.layer.id
                val isOn = id in shown
                DropdownMenuItem(
                    { Text(row.layer.displayName) },
                    {
                        val next = if (isOn) shown - id else shown + id
                        if (next.isNotEmpty()) screens.yearCalendars = next.takeIf { it != all }
                    },
                    Modifier.semantics { contentDescription = "${row.layer.displayName}, ${if (isOn) "shown" else "hidden"}" },
                    leadingIcon = { if (isOn) Icon(Icons.Default.Check, null, tint = theme.goldText) else androidx.compose.foundation.layout.Spacer(Modifier.padding(12.dp)) },
                )
            }
        }
    }
}
