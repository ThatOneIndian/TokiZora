package app.hoshizora.tokizora

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.FirstRun
import app.hoshizora.tokizora.model.PreferencesStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The setup sheet on a store of its own: shown once, skipped, not shown again; and applied by Done. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class FirstRunUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun fresh(name: String): Pair<PreferencesStorage, SnapshotFile> {
        val prefs = rule.activity.getSharedPreferences(name, Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        return PreferencesStorage(prefs) to SnapshotFile(File(rule.activity.cacheDir, "$name.json").also { it.delete() })
    }

    @Test
    fun shownOnceSkippedAndNotShownAgain() {
        val (storage, file) = fresh("first-run-skip")
        val screens = Screens().apply { setup = FirstRun.take(rule.activity, storage, file, wasUpdated = false) }
        assertTrue(screens.setup)
        val store = CalendarStore(AppSettings(storage), file)
        rule.setContent { Root(store, screens) }

        rule.onNodeWithText("Make it yours", substring = true).assertIsDisplayed()
        rule.onNodeWithText("You can change all of this later in Settings.").assertIsDisplayed()
        // The theme previews live, and goes back.
        rule.onNodeWithTag("setup-theme-Asazora").performClick()
        assertEquals(Appearance.Asazora, store.settings.appearance)
        rule.onNodeWithTag("setup-skip").performScrollTo().performClick()
        rule.waitUntil(5_000) { !screens.setup }
        assertEquals(Appearance.Yozora, store.settings.appearance)
        assertNull(store.preferences.weekStart)
        assertTrue(store.preferences.holidays.isEmpty())

        // The next open, with the same storage, does not ask again.
        assertFalse(FirstRun.take(rule.activity, storage, file, wasUpdated = false))
    }

    @Test
    fun doneAppliesTheChoicesWithNothingToUndo() {
        val (storage, file) = fresh("first-run-done")
        val screens = Screens().apply { setup = true }
        val store = CalendarStore(AppSettings(storage), file)
        rule.setContent { Root(store, screens) }

        rule.onNodeWithTag("setup-theme-Asazora").performClick()
        rule.onNodeWithTag("setup-week").performScrollTo().performClick()
        rule.onNodeWithText("Saturday").performClick()
        rule.onNodeWithTag("setup-holidays-jp").performScrollTo().performClick()
        rule.onNodeWithTag("setup-holidays-us").performScrollTo().performClick()
        // None clears the others.
        rule.onNodeWithTag("setup-holidays-none").performScrollTo().performClick()
        rule.onNodeWithTag("setup-holidays-jp").performScrollTo().performClick()
        rule.onNodeWithTag("setup-done").performScrollTo().performClick()
        rule.waitUntil(5_000) { !screens.setup }

        assertEquals(WeekStart.Saturday, store.preferences.weekStart)
        assertEquals(listOf("jp"), store.preferences.holidays)
        assertEquals(Appearance.Asazora, store.settings.appearance)
        assertFalse(store.canUndo)
        assertNull(store.toast)
    }
}
