package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.DeviceLocale
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The real screens and engine, with the phone's clock and week made up by the test. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class WeekAndClockUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun store(name: String, phone: DeviceLocale): CalendarStore {
        val file = File(rule.activity.cacheDir, name).also { it.delete() }
        return CalendarStore(AppSettings(object : SettingsStorage {
            private val values = mutableMapOf<String, String?>()
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }), SnapshotFile(file), { phone })
    }

    @Test
    fun sundayInSettingsStartsTheMonthOnSunday() {
        val store = store("week.json", DeviceLocale(hour12 = false, weekStart = WeekStart.Monday))
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithText("Month").performClick()
        rule.onAllNodesWithTag("weekday", useUnmergedTree = true).onFirst().assertTextEquals("Mon")

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithTag("week-start").performScrollTo().performClick()
        rule.onNodeWithText("Sunday").performClick()
        assertEquals(WeekStart.Sunday, store.preferences.weekStart)

        rule.onNodeWithText("Month").performClick()
        rule.onAllNodesWithTag("weekday", useUnmergedTree = true).onFirst().assertTextEquals("Sun")
        val first = store.today.withDayOfMonth(1).weekStart(WeekStart.Sunday)
        rule.onAllNodesWithTag("month-day").onFirst().assertContentDescriptionContains(first.text("EEEE, MMMM d"), substring = true)
    }

    @Test
    fun aCardReadsInTheTwelveHourClock() {
        val store = store("clock.json", DeviceLocale(hour12 = true))
        val today = store.today
        store.save(CalendarItem("s", title = "Standup", timeMode = TimeMode.FloatingLocal("${today}T14:30:00", "${today}T15:00:00")))
        rule.setContent { Root(store, Screens()) }
        rule.waitUntilExactlyOneExists(hasTestTag("event-card") and hasContentDescription("Standup, 2:30 PM to 3:00 PM", substring = true), 5_000)
    }

    @Test
    fun theDatePickerStartsItsWeeksOnTheChosenDay() {
        val store = store("picker.json", DeviceLocale(hour12 = false, weekStart = WeekStart.Monday))
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        val today = store.today
        rule.runOnIdle {
            screens.edit(CalendarItem("p", title = "Pick", timeMode = TimeMode.FloatingLocal("${today}T10:00:00", "${today}T11:00:00")), store)
        }
        for (start in listOf(WeekStart.Sunday, WeekStart.Saturday, WeekStart.Monday)) {
            rule.runOnIdle { store.setWeekStart(start) }
            rule.onNodeWithContentDescription("Starts on", substring = true).performScrollTo().performClick()
            // The headers of the seven columns, left to right.
            val names = DayOfWeek.entries.map { it.getDisplayName(TextStyle.FULL, Locale.getDefault()) }
            rule.waitUntil(5_000) { names.all { rule.onAllNodes(hasContentDescription(it)).fetchSemanticsNodes().isNotEmpty() } }
            val leftmost = names.minBy { rule.onAllNodes(hasContentDescription(it)).fetchSemanticsNodes().first().boundsInRoot.left }
            assertEquals(start.day.getDisplayName(TextStyle.FULL, Locale.getDefault()), leftmost)
            rule.onNodeWithText("Cancel").performClick()
        }
    }
}
