@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package app.hoshizora.tokizora.ui

import android.Manifest
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.DeviceCalendars

/**
 * One calm sheet on the first open. Every row already shows what is in force, so doing nothing is
 * fine. The choices are kept here and applied by Done; Skip, Back and swiping away change nothing
 * (the theme previews live and goes back).
 */
@Composable
fun SetupSheet(store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val context = LocalContext.current
    val settings = store.settings
    val original = rememberSaveable { settings.appearance.name }
    var week by rememberSaveable { mutableStateOf(store.preferences.weekStart?.name) }
    var holidays by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var phoneCalendars by rememberSaveable { mutableStateOf(settings.deviceCalendarsOn && DeviceCalendars.isAllowed(context)) }
    var alerts by rememberSaveable { mutableStateOf(settings.alertsOn && Alerts.isAllowed(context)) }
    // A refusal turns the switch back off, without a word.
    val askCalendars = rememberAsk(Manifest.permission.READ_CALENDAR) { phoneCalendars = it }
    val askNotifications = rememberAsk(Manifest.permission.POST_NOTIFICATIONS) { alerts = it }

    fun skip() {
        settings.appearance = Appearance.valueOf(original)
        screens.setup = false
    }
    fun done() {
        val start = week?.let(WeekStart::valueOf)
        if (!store.applySetup(start, holidays.toSet())) return
        if (phoneCalendars != settings.deviceCalendarsOn) settings.deviceCalendarsOn = phoneCalendars
        if (alerts != settings.alertsOn) {
            settings.alertsOn = alerts
            Alerts.check(context)
        }
        screens.setup = false
    }

    ModalBottomSheet(::skip, Modifier.testTag("setup-sheet"), sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = theme.sky) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 20.dp), Arrangement.spacedBy(16.dp)) {
            Column {
                Text("Make it yours", Modifier.semantics { heading() }, style = ui(22, 600, theme.textPrimary))
                Note("You can change all of this later in Settings.")
            }
            Card("Theme") {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Appearance.entries.forEachIndexed { i, option ->
                        SegmentedButton(
                            settings.appearance == option, { settings.appearance = option }, SegmentedButtonDefaults.itemShape(i, Appearance.entries.size),
                            Modifier.testTag("setup-theme-${option.name}"), icon = { },
                            colors = SegmentedButtonDefaults.colors(activeBorderColor = theme.gold, inactiveContainerColor = theme.elevated),
                        ) { CappedText(1f) { Text(option.label, style = ui(14, 500), maxLines = 1) } }
                    }
                }
            }
            Card {
                val options = listOf<Pair<String?, String>>(null to "As on this device (${store.locale.weekStart.label})") + WeekStart.entries.map { it.name to it.label }
                Box(Modifier.testTag("setup-week")) { Choice("Week starts on", options, week) { week = it } }
            }
            Card("Holidays") {
                FlowRow(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(4.dp)) {
                    HolidayChip("None", holidays.isEmpty(), "setup-holidays-none") { holidays = emptyList() }
                    for (calendar in store.holidayCalendars) {
                        val label = calendar.name.substringAfter("· ")
                        HolidayChip(label, calendar.country in holidays, "setup-holidays-${calendar.country}") {
                            holidays = if (calendar.country in holidays) holidays - calendar.country else holidays + calendar.country
                        }
                    }
                }
            }
            Card {
                Switching("Show your phone’s calendars", phoneCalendars, Modifier.testTag("setup-phone-calendars")) {
                    if (!it) phoneCalendars = false
                    else if (DeviceCalendars.isAllowed(context)) phoneCalendars = true
                    else askCalendars()
                }
                Switching("Alert me before events", alerts, Modifier.testTag("setup-alerts")) {
                    if (!it) alerts = false
                    else if (Build.VERSION.SDK_INT < 33 || Alerts.isAllowed(context)) alerts = true
                    else askNotifications()
                }
            }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                TextButton(::skip, Modifier.weight(1f).heightIn(min = 52.dp).testTag("setup-skip")) { Text("Skip", style = ui(17, 500, theme.goldText)) }
                Button(
                    ::done, Modifier.weight(1f).heightIn(min = 52.dp).testTag("setup-done"),
                    colors = ButtonDefaults.buttonColors(theme.gold, theme.onGold), shape = RoundedCornerShape(14.dp),
                ) { Text("Done", style = ui(17, 600)) }
            }
        }
    }
}

@Composable
private fun HolidayChip(label: String, isSelected: Boolean, tag: String, toggle: () -> Unit) {
    val theme = LocalTheme.current
    FilterChip(
        isSelected, toggle, { Text(label, style = ui(15, 500)) }, Modifier.testTag(tag).heightIn(min = 48.dp),
        colors = FilterChipDefaults.filterChipColors(selectedContainerColor = theme.gold.copy(alpha = 0.18f), selectedLabelColor = theme.goldText),
    )
}
