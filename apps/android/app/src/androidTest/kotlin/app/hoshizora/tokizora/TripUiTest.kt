package app.hoshizora.tokizora

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TripRole
import app.hoshizora.tokizora.model.AppSettings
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

/** A trip with one thing already in the calendar: it is added with one tap, and the form says what it is on the trip. */
@RunWith(AndroidJUnit4::class)
class TripUiTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun addAnExistingThingAndMakeItAStay() {
        val values = mutableMapOf<String, String?>()
        val storage = object : SettingsStorage {
            override fun get(key: String) = values[key]
            override fun set(key: String, value: String?) { values[key] = value }
        }
        val store = CalendarStore(AppSettings(storage), SnapshotFile(File(rule.activity.cacheDir, "trip-ui.json").also { it.delete() }))
        val (from, to) = store.today.plusDays(10).toString() to store.today.plusDays(13).toString()
        store.save(CalendarItem("trip", kind = ItemKind.Context, title = "Kyoto", timeMode = TimeMode.AllDay(from, to)))
        store.save(CalendarItem("inn", title = "Ryokan", timeMode = TimeMode.AllDay(from, from)))
        val screens = Screens()
        rule.setContent { Root(store, screens) }

        screens.trip = "trip"
        rule.onNodeWithTag("trip-add-to").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Ryokan").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { store.stored("inn")?.tripId == "trip" }
        assertNotNull(store.toast?.action)

        screens.trip = null
        screens.edit(store.stored("inn")!!, store)
        rule.onNodeWithText("This is").performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithText("Stay").performSemanticsAction(SemanticsActions.OnClick)
        rule.onNodeWithTag("editor-save").performSemanticsAction(SemanticsActions.OnClick)
        rule.waitUntil(5_000) { store.stored("inn")?.tripRole == TripRole.Stay }
        assertEquals("trip", store.stored("inn")?.tripId)
    }
}
