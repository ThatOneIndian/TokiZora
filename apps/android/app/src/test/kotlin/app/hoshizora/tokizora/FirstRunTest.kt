package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EnginePreferences
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.FirstRun
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The setup sheet's rule, and how its choices reach the calendar: real engine, real files. */
class FirstRunTest {
    @get:Rule val folder = TemporaryFolder()
    private val file get() = File(folder.root, "tokizora.json")
    private fun store() = CalendarStore(AppSettings(MapStorage()).apply { fixedZone = "UTC" }, SnapshotFile(file))

    @Test
    fun itIsDueOnlyForATrulyFreshInstall() {
        assertTrue(FirstRun.isDue(wasSeen = false, hasCalendar = false, hasSettings = false, wasUpdated = false))
        assertFalse(FirstRun.isDue(wasSeen = true, hasCalendar = false, hasSettings = false, wasUpdated = false))
        assertFalse(FirstRun.isDue(wasSeen = false, hasCalendar = true, hasSettings = false, wasUpdated = false))
        assertFalse(FirstRun.isDue(wasSeen = false, hasCalendar = false, hasSettings = true, wasUpdated = false))
        assertFalse(FirstRun.isDue(wasSeen = false, hasCalendar = false, hasSettings = false, wasUpdated = true))
    }

    @Test
    fun choicesAreOneChangeOfThePreferencesWithNothingToUndo() {
        // A calendar from before, with other preferences the sheet knows nothing about.
        val before = Engine()
        before.editPreferences { it.copy(syncLocalOnlyItems = true, defaultRecurrenceTzMode = "followCurrent") }
        before.create(CalendarItem("task", ItemKind.Task, "Book tickets"))
        SnapshotFile(file).write(before.snapshot())

        val store = store()
        assertTrue(store.applySetup(WeekStart.Saturday, setOf("us", "jp")))
        assertNull("no toast", store.toast)
        assertFalse(store.canUndo)
        assertFalse(store.canRedo)
        store.undo()
        assertEquals(listOf("jp", "us"), store.preferences.holidays)
        val all = EnginePreferences(true, "followCurrent", WeekStart.Saturday, listOf("jp", "us"))
        assertEquals(all, store.preferences)
        // Saved, with what was there before.
        val again = store()
        assertEquals(all, again.preferences)
        assertEquals(listOf("Book tickets"), again.unscheduled.map { it.title })
        // And no step of its own in the history of the engine.
        assertFalse(Engine.fromSnapshot(file.readText()).let { it.undo() != null })
    }

    @Test
    fun doingNothingWritesNothing() {
        val store = store()
        assertTrue(store.applySetup(null, emptySet()))
        assertFalse("nothing really changed, so nothing is saved", file.exists())
        assertNull(store.toast)
    }

    @Test
    fun anEarlierEditStaysButItsUndoIsGone() {
        val store = store()
        store.save(CalendarItem("task", ItemKind.Task, "Pack"))
        assertTrue(store.canUndo)
        store.applySetup(WeekStart.Sunday, emptySet())
        assertFalse(store.canUndo)
        assertEquals(listOf("Pack"), store().unscheduled.map { it.title })
        assertEquals(WeekStart.Sunday, store().preferences.weekStart)
    }
}
