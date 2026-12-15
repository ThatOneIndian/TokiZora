package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** One event in two calendars is one card that says so; the Calendars page can show both. */
@RunWith(AndroidJUnit4::class)
class CopiesUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun aCardSaysWhereElseItIsAndTheSwitchShowsEveryCopy() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "copies.json").also { it.delete() }))
        val day = store.today.toString()
        store.save(CalendarItem("t1", title = "Team lunch", timeMode = TimeMode.AllDay(day, day)))
        assertTrue(store.importIcs(store.export()!!.text))
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        rule.openView("Agenda")

        // The other calendar is the imported file's, named as in Calendars; the shown one is not named.
        rule.onNodeWithContentDescription("also in Tokizora", substring = true).assertExists()

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithText("Calendars and files").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("show-every-copy").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertTrue(store.preferences.showEveryCopy)
    }
}
