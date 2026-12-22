@file:OptIn(ExperimentalMaterial3Api::class)

package app.hoshizora.tokizora.ui

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.hoshizora.tokizora.core.TravelMode
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.clockOfMinute
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CountdownWidget
import app.hoshizora.tokizora.model.MonthWidget
import java.time.Instant
import java.time.ZoneId
import uniffi.tokizora_uniffi.coreVersion

private enum class Page { MainZone, SecondZone, Calendars, Templates, Trash, Sky, Sync }

@Composable
fun SettingsScreen(store: CalendarStore, screens: Screens) {
    var page by rememberSaveable { mutableStateOf<Page?>(null) }
    val settings = store.settings
    val context = LocalContext.current
    fun zonesChanged() {
        store.refreshToday()
        Alerts.check(context)
        page = null
    }
    when (page) {
        Page.MainZone -> ZonePicker("Main time zone", "Follow my device", settings.fixedZone, { page = null }) {
            settings.fixedZone = it
            zonesChanged()
        }
        Page.SecondZone -> ZonePicker("Second time zone", "None", settings.companionZone, { page = null }) {
            settings.companionZone = it
            zonesChanged()
        }
        Page.Calendars -> CalendarsScreen(store) { page = null }
        Page.Templates -> TemplatesScreen(store) { page = null }
        Page.Trash -> TrashScreen(store) { page = null }
        Page.Sky -> SkyCityPicker(store) { page = null }
        Page.Sync -> LocalSync.current?.let { SyncScreen(store, it) { page = null } }
        null -> SettingsList(store, screens) { page = it }
    }
}

@Composable
private fun SettingsList(store: CalendarStore, screens: Screens, open: (Page) -> Unit) {
    val context = LocalContext.current
    val theme = LocalTheme.current
    val settings = store.settings
    val sync = LocalSync.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 88.dp), Arrangement.spacedBy(16.dp)) {
        Box(Modifier.heightIn(min = 56.dp), Alignment.CenterStart) {
            Text("Settings", Modifier.semantics { heading() }, style = editorial(30, theme.textPrimary))
        }
        Card("Theme") {
            AppearanceChoice(settings)
            Note("Yozora is the night sky, Asazora is daylight. Dynamic sky follows the sun.")
        }
        AlertsCard(store)
        TravelCard(store)
        WeekCard(store)
        ViewCard(store) { open(Page.Sky) }
        Card("Time zones") {
            val main = settings.fixedZone?.let { settings.viewZone.city } ?: "Follow device (${settings.deviceZone.city})"
            ValueRow("Main", main) { open(Page.MainZone) }
            ValueRow("Second", settings.companion?.city ?: "None") { open(Page.SecondZone) }
            Note("The second zone’s start time appears on each fixed event.")
        }
        Card {
            Switching("Fold quiet hours", settings.quietHoursCollapsed) { settings.quietHoursCollapsed = it }
            Note("Shows ${clockOfMinute(0, store.hour12)}–${clockOfMinute(6 * 60, store.hour12)} as one slim line.")
        }
        Card {
            Switching("Insights", settings.insightsOn, Modifier.testTag("insights-toggle")) { settings.insightsOn = it }
            if (settings.insightsOn) ValueRow("Open insights", "") { screens.insights = true }
            Note("A page that adds up where the time went, by week or month. It never scores you.")
        }
        Card {
            ValueRow("Calendars and files", "") { open(Page.Calendars) }
            Note("Make calendars, show the ones on your device, and import or export .ics files.")
        }
        Card {
            ValueRow("Templates", store.templates.size.takeIf { it > 0 }?.toString().orEmpty()) { open(Page.Templates) }
            Note("Events you repeat in your own way, started in Quick Add with a slash.")
        }
        Card {
            ValueRow("Trash", store.trash.size.takeIf { it > 0 }?.toString().orEmpty()) { open(Page.Trash) }
            Note("What you delete waits here for 30 days.")
        }
        if (sync != null) {
            Card {
                ValueRow("Sync · Beta", sync.summary) { open(Page.Sync) }
                Note("Have this calendar on your other phones, tablets and computers too.")
            }
        }
        BackupCard(store)
        if (AgendaWidget.canPin(context)) {
            Card {
                ValueRow("Agenda widget", "Add") { AgendaWidget.pin(context, AgendaWidget::class.java) }
                ValueRow("Month widget", "Add") { AgendaWidget.pin(context, MonthWidget::class.java) }
                ValueRow("Countdown widget", "Add") { AgendaWidget.pin(context, CountdownWidget::class.java) }
                Note("Your next events, the whole month, or the days until your next trip, on your home screen.")
            }
        }
        Card {
            ValueRow("Calendar", if (sync?.isOn == true) "Synced with your account" else "On this device only")
            ValueRow("Engine", remember { coreVersion() })
            Note("Nothing is sent anywhere unless you share it or turn on sync.")
        }
    }
}

/** Which day the Month view, the week strip and the widgets begin on. */
@Composable
private fun WeekCard(store: CalendarStore) = Card {
    val phone = store.locale.weekStart
    val options = listOf<Pair<WeekStart?, String>>(null to "As on this device (${phone.label})") + WeekStart.entries.map { it to it.label }
    Box(Modifier.testTag("week-start")) { Choice("Week starts on", options, store.preferences.weekStart) { store.setWeekStart(it) } }
    Note("Used by Month, the week at the top of Day, the widgets and “next week” in Quick add.")
}

@Composable
private fun TravelCard(store: CalendarStore) = Card {
    val settings = store.travel.settings
    Switching("Automatic travel time", settings.enabled, Modifier.testTag("travel-toggle")) { store.setTravel(store.travel.settings.copy(enabled = it)) }
    if (settings.enabled) {
        Choice("Travel by", TravelMode.entries.map { it to it.label }, settings.defaultMode) { store.setTravel(store.travel.settings.copy(defaultMode = it)) }
        Address("Home address", settings.homeAddress, Modifier.testTag("travel-home")) { store.setTravel(store.travel.settings.copy(homeAddress = it)) }
        Address("Work address", settings.workAddress) { store.setTravel(store.travel.settings.copy(workAddress = it)) }
    }
    Note("Choose it on each event to get the time it takes to get there. Times are demo estimates until live maps arrive; addresses stay on this device.")
}

/** Saved once the typing is over: when the field is left, or the app or page is. */
@Composable
private fun Address(label: String, saved: String?, modifier: Modifier = Modifier, save: (String?) -> Unit) {
    var text by rememberSaveable { mutableStateOf(saved.orEmpty()) }
    val focus = LocalFocusManager.current
    val keep by rememberUpdatedState { save(text.trim().ifEmpty { null }) }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { keep() }
    DisposableEffect(Unit) { onDispose { keep() } }
    Field(
        text, label, modifier.onFocusChanged { if (!it.isFocused) keep() },
        options = KeyboardOptions(KeyboardCapitalization.Words, imeAction = ImeAction.Done), actions = KeyboardActions { focus.clearFocus() },
    ) { text = it }
}

@Composable
private fun AlertsCard(store: CalendarStore) = Card {
    val theme = LocalTheme.current
    val settings = store.settings
    val context = LocalContext.current
    var isAllowed by remember { mutableStateOf(Alerts.isAllowed(context)) }
    val ask = rememberAsk(Manifest.permission.POST_NOTIFICATIONS) { isAllowed = Alerts.isAllowed(context) }
    // Back from the phone's own settings.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { isAllowed = Alerts.isAllowed(context) }
    Switching("Event alerts", settings.alertsOn, Modifier.testTag("alerts-toggle")) {
        settings.alertsOn = it
        Alerts.check(context)
        if (it && !isAllowed && Build.VERSION.SDK_INT >= 33) ask()
    }
    if (settings.alertsOn) {
        Choice("Alert me", listOf(0 to "On time") + listOf(5, 10, 15).map { it to "$it min early" }, settings.alertLead) {
            settings.alertLead = it
            Alerts.check(context)
        }
    }
    if (settings.alertsOn && !isAllowed) {
        Note("Notifications are turned off for Tokizora, so alerts can’t appear.", isError = true)
        TextButton({
            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        }) { Text("Allow in device settings", style = ui(16, 500, theme.goldText)) }
    } else {
        Note("Tells you when to get ready or leave, counting prep and travel time.")
    }
}

/** Region/city names only; the phone also knows many outdated aliases. */
private val ZONES: List<String> by lazy {
    val regions = setOf("Africa", "America", "Antarctica", "Arctic", "Asia", "Atlantic", "Australia", "Europe", "Indian", "Pacific")
    (ZoneId.getAvailableZoneIds().filter { it.substringBefore('/') in regions && '/' in it } + "UTC").sorted()
}

@Composable
internal fun ZonePicker(title: String, noneLabel: String, selection: String?, back: () -> Unit, pick: (String?) -> Unit) {
    val theme = LocalTheme.current
    var search by rememberSaveable { mutableStateOf("") }
    val now = remember { Instant.now() }
    val hour12 = LocalHour12.current
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize()) {
        BackTitle(title, back)
        Field(search, "Search city", Modifier.padding(horizontal = 16.dp)) { search = it }
        LazyColumn(Modifier.fillMaxSize()) {
            val query = search.trim().replace(' ', '_')
            if (query.isEmpty()) item { ZoneRow(noneLabel, null, selection == null) { pick(null) } }
            items(ZONES.filter { it.contains(query, ignoreCase = true) }, key = { it }) { id ->
                ZoneRow(id.replace('_', ' '), now.local(ZoneId.of(id)).clock(hour12), selection == id) { pick(id) }
            }
        }
    }
}

@Composable
internal fun BackTitle(title: String, back: () -> Unit) {
    val theme = LocalTheme.current
    Row(Modifier.heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(back) { Icon(Icons.AutoMirrored.Default.ArrowBack, "Back", tint = theme.textPrimary) }
        Text(title, Modifier.semantics { heading() }, style = ui(18, 600, theme.textPrimary))
    }
}

@Composable
private fun ZoneRow(label: String, time: String?, isSelected: Boolean, pick: () -> Unit) {
    val theme = LocalTheme.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(onClick = pick).semantics { selected = isSelected }.padding(horizontal = 20.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Text(label, Modifier.weight(1f), style = ui(16, color = theme.textPrimary))
        if (time != null) Text(time, style = ui(14, color = theme.textTertiary))
        if (isSelected) Icon(Icons.Default.Check, null, tint = theme.goldText)
    }
}
