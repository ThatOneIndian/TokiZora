package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.onChild
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Runs the real screens and engine on an empty calendar of its own; the app's data is not touched. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class SmokeTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val settings = object : SettingsStorage {
        private val values = mutableMapOf<String, String?>()
        override fun get(key: String) = values[key]
        override fun set(key: String, value: String?) { values[key] = value }
    }

    @Test
    fun quickAddEditAndUndo() {
        val file = File(rule.activity.cacheDir, "smoke.json").also { it.delete() }
        val store = CalendarStore(AppSettings(settings), SnapshotFile(file))
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithTag("quick-add").performClick()
        rule.onNodeWithTag("quick-add-field").performTextInput("Dentist 2pm 1h +25m drive")
        rule.onNodeWithTag("quick-add-save").performClick()

        val card = hasTestTag("event-card") and hasContentDescription("Dentist", substring = true)
        rule.waitUntilExactlyOneExists(card, 5_000)
        rule.onNode(card).performScrollTo().performClick()
        rule.onNodeWithTag("editor-title").performTextInput("Second ")
        rule.onNodeWithTag("editor-save").performClick()

        val edited = hasTestTag("event-card") and hasContentDescription("Second", substring = true)
        rule.waitUntilExactlyOneExists(edited, 5_000)
        rule.onNodeWithTag("toast-action").performClick()
        rule.waitUntilDoesNotExist(edited, 5_000)
        rule.onNode(card).assertIsDisplayed()
    }

    @Test
    fun holdAndDragChoosesATime() {
        val file = File(rule.activity.cacheDir, "drag.json").also { it.delete() }
        val store = CalendarStore(AppSettings(settings), SnapshotFile(file))
        // Tomorrow has no current-time line and opens at 08:00, whatever the hour the test runs.
        store.selectedDay = store.today.plusDays(1)
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        val grid = rule.onNodeWithTag("hour-grid")
        grid.performTouchInput {
            // Measured from the visible top: 08:00 is 10 dp down and every hour is 64 dp.
            fun at(hour: Double) = Offset(width * 0.6f, (10 + (hour - 8) * 64).dp.toPx())
            down(at(10.0) + Offset(0f, 4f))
            advanceEventTime(viewConfiguration.longPressTimeoutMillis + 100)
            moveTo(at(11.0))
            moveTo(at(11.4))
        }
        rule.onNodeWithTag("picked-time").assertIsDisplayed()
        rule.onNodeWithTag("picked-time").onChild().assertTextEquals("10:00–11:30 · 1h 30m")
        grid.performTouchInput { up() }
        rule.onNodeWithTag("picked-time").assertDoesNotExist()
        rule.onNodeWithTag("editor-title").performTextInput("Workshop")
        rule.onNodeWithTag("editor-save").performClick()
        val card = hasTestTag("event-card") and hasContentDescription("Workshop, 10:00 to 11:30", substring = true)
        rule.waitUntilExactlyOneExists(card, 5_000)
    }
}
