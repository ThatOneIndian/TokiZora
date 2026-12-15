package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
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
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** "dentist" gives the last time first; a day note opens its day and closes the search. */
@RunWith(AndroidJUnit4::class)
class SearchLogUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theLastTimeComesFirstAndANoteOpensItsDay() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "search-log.json").also { it.delete() }))
        val past = store.today.minusDays(40).toString()
        store.save(CalendarItem("d1", title = "Dentist", timeMode = TimeMode.AllDay(past, past)))
        store.saveNote(store.today.plusDays(3), "Dentist forms to sign")
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        rule.openView("Day")

        screens.query = ""
        rule.waitForIdle()
        rule.onNodeWithTag("search-field").performTextInput("dentist")
        rule.waitForIdle()
        rule.onNodeWithText("Last time").assertExists()
        rule.onNodeWithText("Coming up").assertExists()

        // The note is the one coming up: it opens its day and the search closes.
        rule.onNodeWithText("Dentist forms to sign").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals(null, screens.query)
        assertEquals(store.today.plusDays(3), store.selectedDay)
    }
}
