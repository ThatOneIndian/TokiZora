package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Screens of the second list that are made of forms. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class Forms2UiTest {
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

    /** Tomorrow at noon: never in the folded early hours, whatever time the emulator says. */
    private fun timed(id: String, title: String, zone: ZoneId): CalendarItem {
        val start = LocalDate.now(zone).plusDays(1).atTime(12, 0).atZone(zone).toInstant()
        return CalendarItem(id, title = title, timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(3600).toString()))
    }

    @Test
    fun tentativeIsASwitchThatIsSavedAndShowsAsAQuestionMark() {
        val store = store("tentative")
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.runOnIdle { screens.open(ItemDraft.of(timed("t", "Lunch", store.settings.viewZone), isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-tentative").performScrollTo().assertIsOff()
        rule.onNodeWithTag("editor-tentative").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-tentative").assertIsOn()
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("t")?.isTentative == true }
        assertTrue(store.stored("t")!!.isTentative)

        store.selectedDay = LocalDate.now(store.settings.viewZone).plusDays(1)
        rule.waitUntil(5_000) { screens.draft == null }
        rule.openView("Day")
        rule.waitUntilAtLeastOneExists(hasContentDescription("Lunch", substring = true) and hasContentDescription("tentative", substring = true), 5_000)
        rule.onNode(hasContentDescription("Lunch", substring = true) and hasContentDescription("tentative", substring = true)).assertExists()
    }

    @Test
    fun canMoveIfLateFollowsTheKindAndStoresOnlyAChoice() {
        val store = store("movable")
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.runOnIdle { screens.open(ItemDraft.of(timed("m", "Call", store.settings.viewZone), isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-movable").performScrollTo().assertIsOff()
        rule.onNodeWithTag("editor-movable").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-movable").assertIsOn()
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("m")?.isFlexible == true }

        // Off again is what an event does anyway: nothing is kept.
        rule.runOnIdle { screens.open(store.draft(store.stored("m")!!)) }
        rule.onNodeWithTag("editor-movable").performScrollTo().assertIsOn()
        rule.onNodeWithTag("editor-movable").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("m") != null && store.stored("m")?.isFlexible == null }
    }

    @Test
    fun theMenuOffersFifteenAndThirtyFirstAndEverythingAsASecondChoice() {
        val store = store("late-menu")
        rule.setContent { Root(store, Screens()) }

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Move by 15 min").assertIsDisplayed()
        rule.onNodeWithText("Move by 30 min").assertIsDisplayed()
        rule.onNodeWithText("Move everything…").performClick()
        rule.onNodeWithText("Move by 60 min").assertIsDisplayed()
        rule.onNodeWithText("Fixed plans move too.").assertIsDisplayed()
    }

    @Test
    fun aTaskCanRepeatDaysAfterItIsDoneAndAYearlyItemCountsFromAYear() {
        val store = store("after-done")
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.runOnIdle { screens.open(ItemDraft.of(CalendarItem("w", kind = ItemKind.Task, title = "Water"), isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-repeat").performScrollTo().performClick()
        rule.onNodeWithText("Days after it is done…").performClick()
        rule.onNodeWithTag("editor-after-days").performScrollTo().performTextReplacement("10")
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("w")?.repeatAfterDays == 10 }
        assertNull(store.stored("w")!!.rrule)

        val day = LocalDate.now(store.settings.viewZone)
        val birthday = CalendarItem("b", title = "Birthday", rrule = "FREQ=YEARLY", timeMode = TimeMode.AllDay(day.toString(), day.toString()))
        rule.runOnIdle { screens.open(ItemDraft.of(birthday, isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-start-year").performScrollTo().performTextReplacement("2000")
        rule.onNodeWithText("Adds the number to the title", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("b")?.startYear == 2000 }
    }
}
