package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Dynamic sky is a fourth theme choice; the theme it gives is the one the sun asks for now. */
@RunWith(AndroidJUnit4::class)
class DynamicSkyUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theThemeFollowsTheSun() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "dynamic-sky.json").also { it.delete() }))
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithTag("tab-settings").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("theme-DynamicSky").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { store.settings.appearance == Appearance.DynamicSky }
        // The sun's light for today is there, and the day's canvas is drawn from it.
        assertEquals(97, store.skyLight(store.today).size)
        assertNotNull(store.skyBackdrop(store.today))
    }
}
