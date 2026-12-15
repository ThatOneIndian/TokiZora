package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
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

/** Year: the title and arrows are the year's; a month name opens Month. */
@RunWith(AndroidJUnit4::class)
class YearUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theYearHasItsArrowsAndAMonthNameOpensThatMonth() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "year.json").also { it.delete() }))
        val day = store.today.toString()
        store.save(CalendarItem("p1", title = "Picnic", timeMode = TimeMode.AllDay(day, day)))
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        rule.openView("Year")

        rule.onNodeWithTag("calendar-title").assertIsDisplayed()
        rule.onNodeWithText(store.today.year.toString()).assertIsDisplayed()
        rule.onNodeWithTag("year-list").assertIsDisplayed()
        rule.onNodeWithContentDescription("Next year").performClick()
        rule.onNodeWithText((store.today.year + 1).toString()).assertIsDisplayed()
        rule.onNodeWithText("Today").performClick()
        rule.onNodeWithText(store.today.year.toString()).assertIsDisplayed()

        rule.onNodeWithTag("year-month-${store.today.monthValue}").performClick()
        rule.waitForIdle()
        assertEquals(Tab.Month, screens.tab)
    }
}
