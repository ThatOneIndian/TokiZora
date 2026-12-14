package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import app.hoshizora.tokizora.ui.Tab
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The bar's Calendar with its four views: they share one title, Today works in each, the last view is remembered. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class CalendarViewsUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val values = mutableMapOf<String, String?>()
    private val storage = object : SettingsStorage {
        override fun get(key: String) = values[key]
        override fun set(key: String, value: String?) { values[key] = value }
    }

    @Test
    fun viewsShareATitleTodayWorksAndTheLastViewIsKept() {
        val file = File(rule.activity.cacheDir, "views.json").also { it.delete() }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(file))
        val zone = store.settings.viewZone
        val later = store.today.plusDays(1)
        fun at(day: java.time.LocalDate, hour: Int) = day.atTime(hour, 0).atZone(zone).toInstant().toString()
        rule.runOnIdle {
            store.save(CalendarItem("a", title = "Standup", timeMode = TimeMode.FixedUtc(at(later, 10), at(later, 11))))
            store.selectedDay = store.today.plusDays(40)
        }
        val screens = Screens { store.settings.calendarView }
        rule.setContent { Root(store, screens) }

        rule.onNodeWithTag("tab-calendar").assertIsDisplayed()
        rule.onNodeWithTag("tab-todo").assertIsDisplayed()
        rule.onNodeWithTag("tab-settings").assertIsDisplayed()

        for (view in listOf("Day", "Week", "Agenda")) {
            rule.runOnIdle { store.selectedDay = store.today.plusDays(40) }
            rule.openView(view)
            if (view != "Agenda") rule.onNodeWithTag("calendar-title").assertContentDescriptionEquals(store.selectedDay.text("MMMM yyyy"))
            // The agenda opens on today, so it has nothing to go back to.
            if (view != "Agenda") rule.onNodeWithText("Today").performClick()
            assertEquals(if (view == "Agenda") store.today.plusDays(40) else store.today, store.selectedDay)
        }
        // Agenda: today first, tomorrow's event in its own day.
        rule.onNodeWithText("Today · ${store.today.text("EEEE, MMMM d")}").assertIsDisplayed()
        rule.onNodeWithText("Standup").assertIsDisplayed()

        rule.openView("Week")
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("hour-grid").fetchSemanticsNodes().size == 3 }
        rule.onNodeWithTag("tab-todo").performClick()
        rule.onNodeWithTag("tab-calendar").performClick()
        assertEquals(Tab.Week, screens.tab)

        rule.openView("Month")
        rule.waitUntil(5_000) { store.settings.calendarView == Tab.Month }
        rule.onNodeWithContentDescription(store.today.text("EEEE, MMMM d"), substring = true).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        assertEquals(Tab.Day, screens.tab)
        // A fresh start opens in the view it was last in, Day (a day was opened from Month).
        rule.waitUntil(5_000) { store.settings.calendarView == Tab.Day }
        assertEquals(Tab.Day, Screens { store.settings.calendarView }.tab)
    }
}
