package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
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
import java.time.Instant
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The Insights switch adds its row; the page sums the week and says so when nothing was planned. */
@RunWith(AndroidJUnit4::class)
class InsightsUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun theSwitchOpensThePageAndEarlierWeeksCanBeEmpty() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "insights.json").also { it.delete() }))
        val start = Instant.now()
        store.save(CalendarItem("m1", title = "Planning", timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(5400).toString())))
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        assertFalse(store.settings.insightsOn)

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithTag("insights-toggle").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        assertTrue(store.settings.insightsOn)
        rule.onNodeWithText("Open insights").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("insights-total").assertIsDisplayed()
        rule.onNodeWithTag("insights-month").performClick()
        rule.onNodeWithTag("insights-total").assertIsDisplayed()
        rule.onNodeWithTag("insights-week").performClick()
        repeat(2) { rule.onNodeWithContentDescription("Earlier").performClick() }
        rule.onNodeWithTag("insights-empty").assertIsDisplayed()
    }
}
