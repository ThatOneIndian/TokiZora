package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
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

/** A note is added from the menu, edited in place and deleted by emptying it. */
@RunWith(AndroidJUnit4::class)
class DayNotesUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun addEditAndEmptyANote() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "notes-ui.json").also { it.delete() }))
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        rule.openView("Day")
        fun notes() = store.day(store.today, 64.0, 36.0)!!.dayNotes.map { it.text }

        screens.addNote = true
        rule.waitForIdle()
        rule.onNodeWithTag("day-note-field").performTextInput("Bring an umbrella")
        rule.onNodeWithTag("day-note-field").performSemanticsAction(SemanticsActions.OnImeAction)
        rule.waitForIdle()
        assertEquals(listOf("Bring an umbrella"), notes())
        rule.onNodeWithText("Bring an umbrella").assertExists()

        rule.onNodeWithTag("day-note").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("day-note-field").performTextClearance()
        rule.onNodeWithTag("day-note-field").performTextInput("Umbrella and coat")
        rule.onNodeWithTag("day-note-field").performSemanticsAction(SemanticsActions.OnImeAction)
        rule.waitForIdle()
        assertEquals(listOf("Umbrella and coat"), notes())

        rule.onNodeWithTag("day-note").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("day-note-delete").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitForIdle()
        assertEquals(emptyList<String>(), notes())
    }
}
