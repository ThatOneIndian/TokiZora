package app.hoshizora.tokizora

import android.content.Intent
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.Shortcuts
import app.hoshizora.tokizora.ui.Tab
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The ways in from outside: shared text, Add, Today and Find a time, on the real activity. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class ShortcutsUiTest {
    @get:Rule val rule = createEmptyComposeRule()
    private val app get() = ApplicationProvider.getApplicationContext<TokizoraApp>()

    private fun intent(action: String) = Intent(app, MainActivity::class.java).setAction(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    @Before
    fun clean() {
        app.screens.close()
        app.screens.quickAdd = null
        app.screens.note = null
        app.screens.setup = false
    }

    private fun newIntent(activity: MainActivity, intent: Intent) = InstrumentationRegistry.getInstrumentation().callActivityOnNewIntent(activity, intent)

    private fun share(text: String, subject: String? = null) = intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text).apply {
        if (subject != null) putExtra(Intent.EXTRA_SUBJECT, subject)
    }

    @Test
    fun sharedTextOpensQuickAddFilledInAndAddsNothing() {
        val before = app.store.unscheduled.size
        ActivityScenario.launch<MainActivity>(share("Coffee with Mei\nTomorrow 9am")).use {
            rule.onNodeWithTag("quick-add-field").assertTextContains("Coffee with Mei Tomorrow 9am")
            rule.onNodeWithTag("quick-add-preview").assertIsDisplayed()
        }
        assertEquals(before, app.store.unscheduled.size)
    }

    @Test
    fun aSharedLinkGoesAfterItsSubjectAndTheFieldIsEditable() {
        ActivityScenario.launch<MainActivity>(share("https://example.com/e/42", "Concert")).use {
            rule.onNodeWithTag("quick-add-field").assertTextContains("Concert https://example.com/e/42")
            rule.onNodeWithTag("quick-add-field").performTextInput(" Fri")
            rule.onNodeWithTag("quick-add-field").assertTextContains("Concert https://example.com/e/42 Fri")
        }
    }

    @Test
    fun aShareWhileQuickAddIsOpenReplacesItsText() {
        ActivityScenario.launch<MainActivity>(intent(AgendaWidget.QUICK_ADD)).use { scenario ->
            rule.onNodeWithTag("quick-add-field").assertIsDisplayed()
            scenario.onActivity { newIntent(it, share("Pottery Sat 10am")) }
            rule.onNodeWithTag("quick-add-field").assertTextContains("Pottery Sat 10am")
        }
    }

    @Test
    fun shareComesBeforeTheFirstRunSheet() {
        app.screens.setup = true
        ActivityScenario.launch<MainActivity>(share("Dentist Thu 2pm")).use {
            rule.onNodeWithTag("quick-add-field").assertTextContains("Dentist Thu 2pm")
            rule.onNodeWithTag("setup-sheet").assertDoesNotExist()
            // Closing it brings the sheet, which was waiting.
            rule.runOnIdle { app.screens.quickAdd = null }
            rule.onNodeWithTag("setup-sheet").assertIsDisplayed()
        }
    }

    @Test
    fun todayAndFindATimeWorkWhileTheAppRuns() {
        ActivityScenario.launch<MainActivity>(intent(Intent.ACTION_MAIN)).use { scenario ->
            app.screens.tab = Tab.Settings
            app.store.selectedDay = LocalDate.now().plusDays(9)
            scenario.onActivity { newIntent(it, intent(Shortcuts.SHOW_TODAY)) }
            rule.waitUntil(5_000) { app.screens.tab == Tab.Day && app.store.selectedDay == app.store.today }

            scenario.onActivity { newIntent(it, intent(Shortcuts.FIND_TIME)) }
            rule.onNodeWithText("Find a time").assertIsDisplayed()
            assertTrue(app.screens.findTime != null)

            // Add puts Quick Add over what was open, which is put away.
            scenario.onActivity { newIntent(it, intent(AgendaWidget.QUICK_ADD)) }
            rule.onNodeWithTag("quick-add-field").assertIsDisplayed()
            assertNull(app.screens.findTime)
        }
    }

    @Test
    fun aFormBeingWrittenIsLeftAloneAndTheUserIsTold() {
        ActivityScenario.launch<MainActivity>(intent(Intent.ACTION_MAIN)).use { scenario ->
            assertTrue(app.store.save(CalendarItem("p", kind = ItemKind.Task, title = "Pack")))
            val draft = app.store.draft(app.store.stored("p")!!)
            rule.runOnIdle { app.screens.open(draft); app.screens.change(draft.copy(item = draft.item.copy(title = "Half written"))) }
            scenario.onActivity { newIntent(it, share("Something else")) }
            rule.onNodeWithText("Finish what you are writing first.").assertIsDisplayed()
            assertNull(app.screens.quickAdd)
            assertEquals("Half written", app.screens.draft?.item?.title)
            rule.runOnIdle { app.screens.open(null) }
        }
    }

    @Test
    fun turningThePhoneDoesNotAskAgain() {
        ActivityScenario.launch<MainActivity>(share("Once")).use { scenario ->
            rule.onNodeWithTag("quick-add-field").assertTextContains("Once")
            rule.runOnIdle { app.screens.quickAdd = null }
            scenario.recreate()
            rule.waitForIdle()
            assertNull(app.screens.quickAdd)
            assertFalse(app.screens.setup)
        }
    }
}
