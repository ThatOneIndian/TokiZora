@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.CalendarStore
import java.time.LocalDate

/** A phone on its side: no room to spare above the timeline, so the bar moves to the side and the switch up. */
@Composable
fun isLowWindow() = LocalConfiguration.current.screenHeightDp < 480

/** Day, Week, Month, Agenda and Year under one title area. Which of them is open is `screens.tab`. */
@Composable
fun CalendarScreen(store: CalendarStore, screens: Screens) {
    val room = room()
    /** The switch shares the title row where a line of its own would cost too much, or where there is room. */
    val isSwitchUp = isLowWindow() || room == Room.Panel
    /** Months away from this one, in Month. */
    var monthOffset by rememberSaveable { mutableLongStateOf(0) }
    /** Counts the taps on Today, which Agenda answers by scrolling. */
    var todayTaps by remember { mutableIntStateOf(0) }
    /** Years away from this one, in Year. */
    var yearOffset by rememberSaveable { mutableLongStateOf(0) }
    var agenda by remember { mutableStateOf(AgendaPlace(store.today, true)) }
    val view = screens.tab
    val hasPanel = room == Room.Panel && view.hasPanel && store.settings.sidePanel
    val month = store.today.withDayOfMonth(1).plusMonths(monthOffset)
    val year = store.today.year + yearOffset.toInt()
    val shown: LocalDate = when (view) {
        Tab.Month -> month
        Tab.Year -> LocalDate.of(year, 1, 1)
        Tab.Agenda -> agenda.top
        else -> store.selectedDay
    }
    val isAway = when (view) {
        Tab.Month -> monthOffset != 0L
        Tab.Year -> yearOffset != 0L
        Tab.Agenda -> !agenda.isAtToday
        else -> store.selectedDay != store.today
    }
    fun today() {
        monthOffset = 0
        yearOffset = 0
        todayTaps++
        store.selectedDay = store.today
    }
    Column(Modifier.fillMaxSize()) {
        CappedText(1.35f) {
            val steps: Stepper? = when (view) {
                Tab.Month -> Stepper("month") { monthOffset += it }
                Tab.Year -> Stepper("year") { yearOffset += it }
                Tab.Week -> if (room == Room.Phone) null else Stepper("week") { store.selectedDay = store.selectedDay.plusWeeks(it) }
                else -> null
            }
            Header(store, screens, shown, isAway, ::today, steps) {
                if (isSwitchUp) ViewSwitch(view, Modifier.weight(1.6f).padding(horizontal = 8.dp)) { screens.tab = it }
            }
            if (!isSwitchUp) ViewSwitch(view, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) { screens.tab = it }
        }
        HorizontalDivider(color = LocalTheme.current.border)
        Row(Modifier.weight(1f)) {
          Box(Modifier.weight(1f).fillMaxHeight()) {
            when (view) {
                Tab.Week -> WeekScreen(store, screens, hasPanel)
                Tab.Month -> MonthScreen(store, screens, month, hasPanel) { day ->
                    // Beside the panel the first tap fills it and the second opens the day.
                    if (!hasPanel || store.selectedDay == day) screens.tab = Tab.Day
                    store.selectedDay = day
                }
                Tab.Agenda -> Readable { AgendaScreen(store, screens, todayTaps) { agenda = it } }
                Tab.Year -> YearScreen(store, screens, year, todayTaps, { picked ->
                    monthOffset = (picked.year * 12L + picked.monthValue) - (store.today.year * 12L + store.today.monthValue)
                    screens.tab = Tab.Month
                }) { day ->
                    store.selectedDay = day
                    screens.tab = Tab.Day
                }
                else -> DayScreen(store, screens)
            }
          }
          if (hasPanel) {
              VerticalDivider(color = LocalTheme.current.border)
              SidePanel(store, screens, Modifier.width(320.dp).fillMaxHeight())
          }
        }
    }
}

/** The views that have a panel beside them on a tablet. Agenda already lists the days; Year needs the room. */
private val Tab.hasPanel get() = this == Tab.Day || this == Tab.Week || this == Tab.Month

/** Arrows that move the title by `unit`s: "week", "month" or "year". */
class Stepper(val unit: String, val step: (Long) -> Unit)

/** Where the agenda is, for the title and for Today. */
data class AgendaPlace(val top: LocalDate, val isAtToday: Boolean)

@Composable
private fun Header(
    store: CalendarStore, screens: Screens, shown: LocalDate, isAway: Boolean, today: () -> Unit, steps: Stepper?,
    switch: @Composable () -> Unit,
) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        // On a phone the arrows take the room of the mark and the long month name. Cormorant has no kanji; the phone's serif does.
        val isRoomy = steps == null || room() != Room.Phone
        if (isRoomy) Text("時空", Modifier.padding(end = 10.dp).clearAndSetSemantics { }, style = TextStyle(theme.goldText, 21.sp, fontFamily = FontFamily.Serif))
        Text(
            if (steps?.unit == "year") shown.text("yyyy") else shown.text(if (isRoomy) "MMMM yyyy" else "MMM yyyy"),
            Modifier.weight(1f).semantics { heading(); contentDescription = if (steps?.unit == "year") shown.text("yyyy") else shown.text("MMMM yyyy") }.testTag("calendar-title"),
            style = editorial(30, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        switch()
        if (isAway) TextButton(today) { Text("Today", style = ui(15, 600, theme.goldText)) }
        if (steps != null) {
            IconButton({ steps.step(-1) }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowLeft, "Previous ${steps.unit}", tint = theme.goldText) }
            IconButton({ steps.step(1) }) { Icon(Icons.AutoMirrored.Default.KeyboardArrowRight, "Next ${steps.unit}", tint = theme.goldText) }
        }
        if (screens.tab == Tab.Year) YearFilter(store, screens)
        if (room() == Room.Panel && screens.tab.hasPanel) {
            val isOn = store.settings.sidePanel
            IconButton({ store.settings.sidePanel = !isOn }, Modifier.testTag("panel-toggle")) {
                Icon(painterResource(R.drawable.ic_side_panel), if (isOn) "Hide side panel" else "Show side panel", tint = if (isOn) theme.goldText else theme.textSecondary)
            }
        }
        IconButton({ screens.query = "" }, Modifier.testTag("search")) { Icon(Icons.Default.Search, "Search", tint = theme.textSecondary) }
        MoreMenu(store, screens)
    }
}

/** A quiet track with the chosen view as a soft gold pill; equal parts, 34 dp to look at and 48 dp to touch. Room for a fifth, Year. */
@Composable
private fun ViewSwitch(selected: Tab, modifier: Modifier, select: (Tab) -> Unit) {
    val theme = LocalTheme.current
    val views = Tab.entries.filter { it.isCalendar }
    Box(modifier.height(48.dp).testTag("view-switch"), Alignment.Center) {
        Box(Modifier.fillMaxWidth().height(34.dp).background(theme.surface, CircleShape))
        Row(Modifier.fillMaxWidth().selectableGroup()) {
            for (view in views) {
                val isSelected = selected == view
                Box(
                    Modifier.weight(1f).height(48.dp).selectable(isSelected, role = Role.Tab, onClick = { select(view) }).testTag("view-${view.name.lowercase()}"),
                    Alignment.Center,
                ) {
                    Box(Modifier.fillMaxWidth().height(34.dp).background(if (isSelected) theme.gold.copy(alpha = 0.16f) else Color.Transparent, CircleShape), Alignment.Center) {
                        CappedText(1f) { Text(view.label, style = ui(14, if (isSelected) 600 else 500, if (isSelected) theme.goldText else theme.textSecondary), maxLines = 1) }
                    }
                }
            }
        }
    }
}

@Composable
private fun MoreMenu(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    var isOpen by remember { mutableStateOf(false) }
    fun close(action: () -> Unit): () -> Unit = { isOpen = false; action() }
    var isEverything by rememberSaveable { mutableStateOf(false) }
    if (isEverything) AlertDialog(
        { isEverything = false }, containerColor = theme.elevated,
        title = { Text("Move everything left today", style = ui(20, 600)) },
        text = { Text("Fixed plans move too.", style = ui(14, color = theme.textSecondary)) },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                for (minutes in listOf(15, 30, 60)) TextButton({ isEverything = false; store.moveEverything(minutes) }) { Text("Move by $minutes min", color = theme.goldText) }
                TextButton({ isEverything = false }) { Text("Cancel") }
            }
        },
    )
    Box {
        IconButton({ isOpen = true }) { Icon(Icons.Default.MoreVert, "More", tint = theme.textSecondary) }
        DropdownMenu(isOpen, { isOpen = false }, containerColor = theme.elevated) {
            if (store.settings.insightsOn) DropdownMenuItem({ Text("Insights") }, close { screens.insights = true }, Modifier.testTag("menu-insights"))
            DropdownMenuItem({ Text("Find a time") }, close { screens.findTime = FindTimeOptions() })
            if (screens.tab == Tab.Day) DropdownMenuItem({ Text("Add a note") }, close { screens.addNote = true }, Modifier.testTag("add-note"))
            DropdownMenuItem({ Text("Undo") }, close { store.undo() }, enabled = store.canUndo)
            DropdownMenuItem({ Text("Redo") }, close { store.redo() }, enabled = store.canRedo)
            if (!store.settings.quietHoursCollapsed) {
                DropdownMenuItem({ Text("Fold quiet hours") }, close { store.settings.quietHoursCollapsed = true })
            }
            HorizontalDivider(color = theme.border)
            Text("Running late?", Modifier.padding(horizontal = 12.dp, vertical = 8.dp), style = ui(13, color = theme.textSecondary))
            for (minutes in listOf(15, 30)) {
                DropdownMenuItem({ Text("Move by $minutes min") }, close { store.runLate(minutes) })
            }
            DropdownMenuItem({ Text("Move everything…") }, close { isEverything = true })
        }
    }
}
