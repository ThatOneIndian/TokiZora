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
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.Bucket
import app.hoshizora.tokizora.core.BucketSpan
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.TaskSection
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

    @Test
    fun toDoHasSectionsThatFoldAndAPlusThatAddsToThem() {
        val store = store("todo-sections")
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        val today = LocalDate.now(store.settings.viewZone)
        rule.runOnIdle {
            store.save(CalendarItem("w", kind = ItemKind.Task, title = "Call the bank", bucket = Bucket(BucketSpan.Week, today.toString())))
            store.save(CalendarItem("l", kind = ItemKind.Task, title = "Plan the trip", bucket = Bucket(BucketSpan.Month, today.plusMonths(2).toString())))
        }
        rule.onNodeWithTag("tab-todo").performClick()
        rule.onNodeWithText("Call the bank").assertIsDisplayed()
        // Later is folded at first.
        rule.onNodeWithText("Plan the trip").assertDoesNotExist()
        rule.onNodeWithTag("todo-Later").performClick()
        rule.onNodeWithText("Plan the trip").assertIsDisplayed()
        rule.onNodeWithTag("todo-ThisWeek").performClick()
        rule.onNodeWithText("Call the bank").assertDoesNotExist()

        rule.onNodeWithTag("todo-add-ThisMonth").performClick()
        rule.onNodeWithTag("quick-add-field").performTextInput("Renew passport")
        rule.onNodeWithTag("quick-add-save").performClick()
        rule.waitUntil(5_000) { store.sectionOf("Renew passport".let { store.taskBuckets.thisMonth.firstOrNull { i -> i.title == it }?.id.orEmpty() }) == TaskSection.ThisMonth }
        rule.onNodeWithText("Renew passport").assertIsDisplayed()
    }

    @Test
    fun ringLikeAnAlarmIsOfferedWithAnAlertAndStored() {
        val store = store("urgent")
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        rule.runOnIdle { screens.open(ItemDraft.of(timed("u", "Flight", store.settings.viewZone), isNew = true, zone = store.settings.viewZone)) }
        rule.onNodeWithTag("editor-urgent").performScrollTo().assertIsOff()
        rule.onNodeWithText("Full screen with sound, for up to 5 minutes.").performScrollTo().assertIsDisplayed()
        rule.onNodeWithTag("editor-urgent").performSemanticsAction(SemanticsActions.OnClick)
        // On Android 14 and later the first time explains the permission in words.
        if (android.os.Build.VERSION.SDK_INT >= 34 && !rule.activity.getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()) {
            rule.onNodeWithText("Open over the lock screen?").assertIsDisplayed()
            rule.onNodeWithText("Not now").performClick()
        }
        rule.onNodeWithTag("editor-save").performClick()
        rule.waitUntil(5_000) { store.stored("u")?.isUrgent == true }

        // No alert, nothing to ring.
        rule.runOnIdle { screens.open(store.draft(store.stored("u")!!)) }
        rule.onNodeWithText("As in Settings", substring = true).performScrollTo().performClick()
        rule.onAllNodesWithText("None").onLast().performClick()
        rule.onNodeWithTag("editor-urgent").assertDoesNotExist()
    }

    @Test
    fun duplicateToCopiesToTheSameDayAndOpensNothing() {
        val store = store("duplicate-to")
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        val zone = store.settings.viewZone
        rule.runOnIdle { store.save(timed("d", "Dentist", zone)) }

        rule.runOnIdle { screens.open(store.draft(store.stored("d")!!)) }
        rule.onNodeWithTag("editor-duplicate-to").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("duplicate-to-save").performClick()
        val tomorrow = LocalDate.now(zone).plusDays(1)
        rule.waitUntil(5_000) { store.range(tomorrow, tomorrow)!!.days.single().timedItems.count { it.item.title == "Dentist" } == 2 }
        rule.onNodeWithTag("editor-title").assertExists()
    }

    @Test
    fun trashListsWhatWasDeletedAndAsksBeforeDeletingForGood() {
        val store = store("trash")
        val screens = Screens()
        rule.setContent { Root(store, screens) }
        rule.runOnIdle { store.save(timed("x", "Dentist", store.settings.viewZone)); store.remove(store.stored("x")!!) }

        rule.onNodeWithText("Settings").performClick()
        rule.onNodeWithText("Trash").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Kept for 30 days.").assertIsDisplayed()
        rule.onNodeWithText("Dentist").assertIsDisplayed()
        rule.onNodeWithContentDescription("Delete Dentist for good").performClick()
        rule.onNodeWithText("This can’t be undone.").assertIsDisplayed()
        rule.onNodeWithTag("trash-sure").performClick()
        rule.onNodeWithText("Nothing here.").assertIsDisplayed()
    }
}
