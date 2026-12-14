package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A full day is spoken as "very busy" in Month, and the Settings switch is on until turned off. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class BusyShadingUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun aFullDayIsVeryBusyAndTheSwitchIsOnByDefault() {
        val file = File(rule.activity.cacheDir, "busy.json").also { it.delete() }
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(file))
        val screens = Screens()
        val day = store.today.withDayOfMonth(15)
        fun at(hour: Int) = day.atTime(hour, 0).atZone(store.settings.viewZone).toInstant().toString()
        rule.runOnIdle {
            store.save(CalendarItem("a", title = "Workshop", timeMode = TimeMode.FixedUtc(at(8), at(12))))
            store.save(CalendarItem("b", title = "Review", timeMode = TimeMode.FixedUtc(at(13), at(17))))
        }
        rule.setContent { Root(store, screens) }

        rule.runOnIdle { screens.tab = Tab.Month }
        rule.onNodeWithContentDescription(day.text("EEEE, MMMM d") + ", very busy", substring = true).performScrollTo()

        assertTrue(store.settings.shadeBusyDays)
        rule.runOnIdle { screens.tab = Tab.Settings }
        rule.onNodeWithTag("shade-busy").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { !store.settings.shadeBusyDays }
        assertFalse(store.settings.shadeBusyDays)
        // Switching it off changes the look only: the day is still spoken as busy.
        rule.runOnIdle { screens.tab = Tab.Month }
        rule.onNodeWithContentDescription(day.text("EEEE, MMMM d") + ", very busy", substring = true).performScrollTo()
    }
}
