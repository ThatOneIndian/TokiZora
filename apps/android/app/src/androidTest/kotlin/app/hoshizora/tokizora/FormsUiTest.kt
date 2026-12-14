package app.hoshizora.tokizora

import android.content.ClipboardManager
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Screens of section 2 that are made of forms. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class FormsUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun store(name: String): CalendarStore {
        val file = File(rule.activity.cacheDir, "$name.json").also { it.delete() }
        val storage = object : SettingsStorage {
            private val values = mutableMapOf<String, String?>()
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        return CalendarStore(AppSettings(storage), SnapshotFile(file))
    }

    @Test
    fun freeTimesCopyAsTextAndSayCopied() {
        val store = store("find-time-copy")
        val screens = Screens().apply { findTime = FindTimeOptions(days = 14, weekdaysOnly = false) }
        rule.setContent { Root(store, screens) }

        rule.onNodeWithTag("find-time-share").assertIsDisplayed()
        rule.onNodeWithTag("find-time-copy").performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
        val clip = rule.activity.getSystemService(ClipboardManager::class.java).primaryClip!!.getItemAt(0).text.toString()
        assertTrue(clip, clip.isNotBlank())
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Copied").fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithText("Copy as text").assertIsDisplayed()
    }

    @Test
    fun aCalendarsAlertShowsInItsEventsAndFollowsTheCalendarPicked() {
        val store = store("calendar-alert")
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithText("Calendars and files").performScrollTo().performClick()
        rule.onNodeWithTag("new-calendar").performScrollTo().performClick()
        rule.onNodeWithTag("calendar-name").performTextInput("Work")
        rule.onNodeWithTag("calendar-alert").assertIsDisplayed()
        rule.onNodeWithText("As in Settings").assertIsDisplayed()
        rule.onNodeWithTag("calendar-alert").performClick()
        rule.onNodeWithText("30 min early").performClick()
        rule.onNodeWithTag("calendar-save").performClick()
        rule.waitUntil(5_000) { store.calendars.any { it.layer.displayName == "Work" } }
        val work = store.calendars.single { it.layer.displayName == "Work" }.layer
        assertEquals(30, work.subscription.alertLeadMin)

        val start = Instant.now().plusSeconds(86_400).truncatedTo(ChronoUnit.HOURS)
        val item = CalendarItem("e", title = "Review", calendarId = work.id, timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(3600).toString()))
        rule.runOnIdle { screens.open(ItemDraft.of(item, isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithText("As in Work: 30 min before").performScrollTo().assertIsDisplayed()
        rule.onNodeWithText("Alerts are off", substring = true).performScrollTo().assertIsDisplayed()

        rule.onNodeWithText("Work").performScrollTo().performClick()
        rule.onNodeWithText("Personal").performClick()
        rule.onNodeWithText("As in Settings: 5 min before").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun aTripCountsDownByDefaultTheSwitchStoresOnlyAChoiceAndTheBannerSaysHowFarAway() {
        val store = store("countdown")
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        val today = LocalDate.now(store.settings.viewZone)
        val trip = CalendarItem("t", kind = ItemKind.Context, title = "Kyoto", timeMode = TimeMode.AllDay(today.plusDays(12).toString(), today.plusDays(15).toString()))

        rule.runOnIdle { screens.open(ItemDraft.of(trip, isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-countdown").performScrollTo().assertIsOn()
        rule.onNodeWithTag("editor-countdown").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-countdown").assertIsOff()
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("t") != null }
        assertEquals(false, store.stored("t")?.countdown)

        // On again is what a trip does anyway: nothing is kept.
        rule.runOnIdle { screens.open(store.draft(store.stored("t")!!)) }
        rule.onNodeWithTag("editor-countdown").performScrollTo().assertIsOff()
        rule.onNodeWithTag("editor-countdown").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("t")?.countdown == null }

        store.selectedDay = today.plusDays(13)
        rule.waitUntil(5_000) { screens.draft == null }
        rule.onNodeWithText("Day").performClick()
        rule.onAllNodesWithText("in 12 days", substring = true).onFirst().assertIsDisplayed()
    }
}
