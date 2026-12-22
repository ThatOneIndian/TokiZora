package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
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
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Choose a city in Settings: the Day header gets the moon and sun line, spoken as one label; Off takes it away. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class SkyUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun aCityGivesTheDayAMoonAndSunLine() {
        val file = File(rule.activity.cacheDir, "sky.json").also { it.delete() }
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(file))
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithTag("sky-line").assertDoesNotExist()
        rule.onNodeWithTag("tab-settings").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Moon and sun").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Search city").performTextInput("toky")
        rule.onNodeWithText("Worked out on this device.").assertExists()
        rule.onNodeWithText("Tokyo").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { store.preferences.skyCity != null }
        assertEquals("Tokyo", store.skyCity?.name)

        rule.onNodeWithContentDescription("Back").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Tokyo").assertExists()
        rule.openView("Day")
        rule.onNodeWithTag("sky-line").assertIsDisplayed().assertContentDescriptionContains("% lit.", substring = true)
        rule.onNodeWithTag("sky-line").assertContentDescriptionContains("Sunrise", substring = true)

        store.setSkyCity(null)
        rule.waitUntil(5_000) { store.preferences.skyCity == null }
        rule.onNodeWithTag("sky-line").assertDoesNotExist()
        assertNull(store.skyCity)
    }

    @Test
    fun theSkyLineOpensACardWithTheBandsAndSettingsGainTheirSwitches() {
        val file = File(rule.activity.cacheDir, "sky-card.json").also { it.delete() }
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(file))
        store.setSkyCity("tokyo")
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithTag("sky-line").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("sky-card").assertIsDisplayed()
        rule.onNodeWithText("Tokyo").assertExists()
        rule.onAllNodesWithText("Golden hour", substring = true).assertCountEquals(2)
        rule.onNodeWithTag("sky-close").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("sky-card").assertDoesNotExist()

        rule.onNodeWithTag("tab-settings").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("sky-bands").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        assertEquals("true", values["showSkyBands"])
        rule.onNodeWithTag("golden-horizon").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { store.preferences.goldenAboveHorizon }
    }
}
