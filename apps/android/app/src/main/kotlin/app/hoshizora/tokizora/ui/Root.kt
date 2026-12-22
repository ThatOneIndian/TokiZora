package app.hoshizora.tokizora.ui

import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.isFromDevice
import app.hoshizora.tokizora.core.isHoliday
import app.hoshizora.tokizora.core.isTrip
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CloudSync
import app.hoshizora.tokizora.model.DeviceCalendars
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.ItemDraft
import kotlinx.coroutines.delay

/** Where the app is: one of the four ways to see the calendar (the bar's Calendar), the to-do list, or Settings. */
enum class Tab(val label: String) {
    Day("Day"), Week("Week"), Month("Month"), Agenda("Agenda"), Year("Year"), Todo("To do"), Settings("Settings");

    val isCalendar get() = ordinal <= Year.ordinal
}

/** The phone's clock: 12 hours with AM and PM, or 24. */
val LocalHour12 = compositionLocalOf { false }

/** The first day of the week the user wants, which pickers drawn by the system library follow too. */
val LocalWeekStart = compositionLocalOf { WeekStart.Monday }

/** Every calendar's name by id, for the words on a card that is in several. */
val LocalCalendarNames = compositionLocalOf { emptyMap<String, String>() }

/** What is open. Lives as long as the app, so turning the phone does not lose a half-written event. */
class Screens(private val start: () -> Tab = { Tab.Day }) {
    private var chosen by mutableStateOf<Tab?>(null)

    /** Until something chooses, the calendar opens in the view it was last left in. */
    var tab: Tab
        get() = chosen ?: start()
        set(value) {
            chosen = value
        }

    /** Quick Add while it is open, with the text it starts from; null when closed. */
    var quickAdd by mutableStateOf<String?>(null)
    /** The To do section Quick Add was opened from: what it makes waits there. */
    var quickAddSection by mutableStateOf<TaskSection?>(null)
    /** Something to tell that no screen's own toast can show, such as "Finish what you are writing first." */
    var note by mutableStateOf<String?>(null)
    /** What is being searched for, while the search is open. */
    var query by mutableStateOf<String?>(null)
    /** What Find a time is looking for, while it is open. */
    var findTime by mutableStateOf<FindTimeOptions?>(null)
    /** The trip whose plan is open. */
    var trip by mutableStateOf<String?>(null)
    /** A file another app handed over, waiting for a yes. */
    var offered by mutableStateOf<Uri?>(null)
    /** The first-run setup sheet is open. */
    var setup by mutableStateOf(false)
    /** Day: an empty note field is open under the all-day area. */
    var addNote by mutableStateOf(false)
    /** Year: the calendars shown, kept while the app is open; null when all are on. */
    var yearCalendars by mutableStateOf<Set<String>?>(null)
    /** Insights is open. */
    var insights by mutableStateOf(false)
    /** A holiday, open in its small read-only view. */
    var holiday by mutableStateOf<CalendarItem?>(null)
    /** An event of the phone's own calendar, about to open in that app. */
    var deviceEvent by mutableStateOf<String?>(null)
    var draft by mutableStateOf<ItemDraft?>(null)
        private set

    /** The draft as opened, to know whether leaving would lose something. */
    private var opened: ItemDraft? = null
    val isDraftChanged get() = draft != opened

    fun open(draft: ItemDraft?) {
        opened = draft
        this.draft = draft
    }

    /** Another calendar's items are only looked at: the phone's open in its own app, holidays in a small view. */
    fun edit(item: CalendarItem, store: CalendarStore) = when {
        item.isFromDevice -> deviceEvent = item.id
        item.isHoliday -> holiday = item
        else -> open(store.draft(item))
    }

    /** On the calendar, a trip opens as its plan. */
    fun show(item: CalendarItem, store: CalendarStore) = if (item.isTrip) trip = item.id else edit(item, store)

    /** Back to the tabs, unless something is being written. True when it worked. */
    fun close(): Boolean {
        if (quickAdd != null || isDraftChanged) return false
        holiday = null
        query = null
        findTime = null
        trip = null
        open(null)
        return true
    }

    fun change(draft: ItemDraft) {
        this.draft = draft
    }
}

@Composable
fun CalendarStore.theme(): Theme = when (settings.appearance) {
    Appearance.Yozora -> Theme.Yozora
    Appearance.Asazora -> Theme.Asazora
    Appearance.System -> if (isSystemInDarkTheme()) Theme.Yozora else Theme.Asazora
    Appearance.DynamicSky -> if (isDaylightNow()) Theme.Asazora else Theme.Yozora
}.copy(layerColors = layerColors)

@Composable
fun Root(store: CalendarStore, screens: Screens, sync: CloudSync? = null) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                store.refreshToday()
                delay(30_000)
            }
        }
    }
    val context = LocalContext.current
    val settings = store.settings
    // Read again on coming back to the app too: access may have been given or taken away.
    LaunchedEffect(lifecycle, settings.deviceCalendarsOn, settings.hiddenDeviceCalendars, store.today) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            DeviceCalendars.watch(context.applicationContext, settings.deviceCalendarsOn, settings.hiddenDeviceCalendars, store.today).collect(store::setDevice)
        }
    }
    LaunchedEffect(screens.deviceEvent) {
        val id = screens.deviceEvent ?: return@LaunchedEffect
        screens.deviceEvent = null
        if (!DeviceCalendars.open(context, id)) store.fail("No calendar app on this device can show that event.")
    }
    // Opens there again next time.
    LaunchedEffect(screens.tab) { if (screens.tab.isCalendar) settings.calendarView = screens.tab }
    TokizoraTheme(store.theme()) {
      CompositionLocalProvider(LocalHour12 provides store.hour12, LocalWeekStart provides store.weekStart, LocalCalendarNames provides store.calendarNames, LocalSync provides sync) {
        Box(Modifier.fillMaxSize().background(LocalTheme.current.sky)) {
            // Kept in place under the editor (scroll positions), but hidden from screen readers.
            Box(if (screens.draft != null || screens.query != null || screens.findTime != null || screens.trip != null || screens.insights) Modifier.clearAndSetSemantics { } else Modifier) { Tabs(store, screens) }
            screens.query?.let { OverPage { SearchScreen(it, store, screens) } }
            screens.findTime?.let { OverPage { FindTimeScreen(it, store, screens) } }
            screens.trip?.let { OverPage { TripScreen(it, store, screens) } }
            if (screens.insights) OverPage { InsightsScreen(store) { screens.insights = false } }
            // A copy made from the form starts as a form of its own.
            screens.draft?.let { key(it.item.id) { OverPage { EditorScreen(it, store, screens) } } }
            screens.offered?.let { OfferedFile(it, store, screens) }
            screens.holiday?.let { HolidayDialog(it, store, screens) }
            // A file another app handed over is asked about first.
            if (screens.setup && screens.offered == null && screens.quickAdd == null) SetupSheet(store, screens)
            screens.quickAdd?.let { QuickAddSheet(store, it, screens.quickAddSection) { screens.quickAdd = null; screens.quickAddSection = null } }
            screens.note?.let { Notice(it, Modifier.align(Alignment.BottomCenter).padding(16.dp)) { screens.note = null } }
        }
      }
    }
}

@Composable
private fun Tabs(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val saved = rememberSaveableStateHolder()
    // The bar is at the side where the window is low (a phone on its side) or wide (a tablet).
    val isRail = isLowWindow() || room() != Room.Phone
    Scaffold(
        containerColor = theme.sky,
        bottomBar = {
            if (!isRail) NavigationBar(containerColor = theme.surface) {
                for (target in Target.entries) {
                    NavigationBarItem(
                        selected = target.isOpen(screens.tab), onClick = { target.open(screens, store) }, modifier = Modifier.testTag("tab-${target.name.lowercase()}"),
                        icon = { target.Icon() }, label = { CappedText(1.5f) { Text(target.label, style = ui(12, 500), maxLines = 1) } },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = theme.goldText, selectedTextColor = theme.goldText, indicatorColor = theme.gold.copy(alpha = 0.16f),
                            unselectedIconColor = theme.textSecondary, unselectedTextColor = theme.textSecondary,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        Row(Modifier.padding(padding).fillMaxSize()) {
            if (isRail) NavigationRail(containerColor = theme.surface) {
                Spacer(Modifier.weight(1f))
                for (target in Target.entries) {
                    NavigationRailItem(
                        selected = target.isOpen(screens.tab), onClick = { target.open(screens, store) }, icon = { target.Icon() },
                        modifier = Modifier.testTag("tab-${target.name.lowercase()}"),
                        label = { CappedText(1.5f) { Text(target.label, style = ui(12, 500), maxLines = 1) } },
                        colors = NavigationRailItemDefaults.colors(
                            selectedIconColor = theme.goldText, selectedTextColor = theme.goldText, indicatorColor = theme.gold.copy(alpha = 0.16f),
                            unselectedIconColor = theme.textSecondary, unselectedTextColor = theme.textSecondary,
                        ),
                    )
                }
                Spacer(Modifier.weight(1f))
            }
            Box(Modifier.weight(1f).fillMaxHeight()) {
                // One state per bar item: the calendar keeps its views' scroll positions when it is left and come back to.
                saved.SaveableStateProvider(if (screens.tab.isCalendar) Tab.Day else screens.tab) {
                    when (screens.tab) {
                        Tab.Todo -> Readable { TodoScreen(store, screens) }
                        Tab.Settings -> Readable { SettingsScreen(store, screens) }
                        else -> CalendarScreen(store, screens)
                    }
                }
                Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.Bottom) {
                    Box(Modifier.weight(1f).padding(end = 12.dp)) { Box(Modifier.widthIn(max = 560.dp)) { ToastBar(store) } }
                    if (screens.tab != Tab.Settings) {
                        FloatingActionButton(
                            onClick = { screens.quickAdd = "" }, Modifier.testTag("quick-add"),
                            containerColor = theme.gold, contentColor = theme.onGold,
                        ) { Icon(Icons.Default.Add, "Quick add") }
                    }
                }
            }
        }
    }
}

/** What the bar offers. */
private enum class Target(val label: String) {
    Calendar("Calendar"), Todo("To do"), Settings("Settings");

    fun isOpen(tab: Tab) = when (this) {
        Calendar -> tab.isCalendar
        Todo -> tab == Tab.Todo
        Settings -> tab == Tab.Settings
    }

    fun open(screens: Screens, store: CalendarStore) {
        screens.tab = when (this) {
            Calendar -> if (screens.tab.isCalendar) screens.tab else store.settings.calendarView
            Todo -> Tab.Todo
            Settings -> Tab.Settings
        }
    }

    @Composable
    fun Icon() = when (this) {
        Calendar -> Icon(Icons.Default.DateRange, null)
        Todo -> Icon(painterResource(R.drawable.ic_todo), null, Modifier.size(24.dp))
        Settings -> Icon(Icons.Default.Settings, null)
    }
}

/** A line over whatever is open, gone after a few seconds. */
@Composable
private fun Notice(text: String, modifier: Modifier, gone: () -> Unit) {
    val theme = LocalTheme.current
    val shape = RoundedCornerShape(18.dp)
    LaunchedEffect(text) {
        delay(5_000)
        gone()
    }
    Text(
        text, modifier.background(theme.elevated, shape).border(1.dp, theme.border, shape).clickable(onClickLabel = "Dismiss", onClick = gone)
            .semantics { liveRegion = LiveRegionMode.Polite }.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 14.dp).testTag("notice"),
        style = ui(14, 500, theme.textPrimary),
    )
}

/** What just happened, with a way back. */
@Composable
private fun ToastBar(store: CalendarStore) {
    val theme = LocalTheme.current
    val toast = store.toast
    val accessibility = LocalAccessibilityManager.current
    // Keeps the text while fading out.
    var shown by remember { mutableStateOf(toast) }
    if (toast != null) shown = toast
    LaunchedEffect(toast) {
        if (toast == null) return@LaunchedEffect
        val time = if (toast.isError) 10_000L else 5_000L
        delay(accessibility?.calculateRecommendedTimeoutMillis(time, containsText = true, containsControls = toast.action != null) ?: time)
        if (store.toast === toast) store.toast = null
    }
    AnimatedVisibility(toast != null, enter = fadeIn(), exit = fadeOut()) {
        val current = shown ?: return@AnimatedVisibility
        val shape = RoundedCornerShape(18.dp)
        Row(
            Modifier.heightIn(min = 56.dp).background(theme.elevated, shape).border(1.dp, theme.border, shape)
                .clickable(onClickLabel = "Dismiss") { store.toast = null }
                .semantics { liveRegion = LiveRegionMode.Polite }.padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                current.text, Modifier.weight(1f, fill = false).padding(end = 8.dp, top = 8.dp, bottom = 8.dp), maxLines = 3,
                style = ui(14, 500, if (current.isError) theme.coralText else theme.textPrimary),
            )
            current.action?.let { action ->
                TextButton({ if (action == CalendarStore.ToastAction.Undo) store.undo() else store.redo() }, Modifier.testTag("toast-action")) {
                    Text(action.name, style = ui(14, 600, theme.goldText))
                }
            }
        }
    }
}
