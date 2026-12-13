package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Switch on Japan's holidays, find Culture Day, read it: both names, and no editor anywhere. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class HolidayUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun japanOnCultureDayShowsBothNamesAndOpensReadOnly() {
        val file = File(rule.activity.cacheDir, "holidays.json").also { it.delete() }
        val settings = object : SettingsStorage {
            private val values = mutableMapOf<String, String?>()
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(settings), SnapshotFile(file))
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithText("Calendars and files").performScrollTo().performClick()
        rule.onNodeWithTag("holiday-jp").performScrollTo().performClick()
        rule.waitUntil(5_000) { store.preferences.holidays == listOf("jp") }
        rule.onNodeWithContentDescription("Back").performClick()

        store.selectedDay = LocalDate.parse("2026-11-03")
        rule.onNodeWithText("Day").performClick()
        rule.onNodeWithText("Culture Day").assertIsDisplayed()
        rule.onNodeWithText("文化の日").assertIsDisplayed()

        rule.onNodeWithText("Culture Day").performClick()
        rule.onNodeWithTag("holiday-view").assertIsDisplayed()
        rule.onNodeWithText("Holidays · Japan").assertIsDisplayed()
        assertNull("no editor", screens.draft)
        rule.onNodeWithTag("holiday-close").performClick()
        rule.waitUntil(5_000) { screens.holiday == null }
        assertEquals(null, screens.draft)
    }
}
