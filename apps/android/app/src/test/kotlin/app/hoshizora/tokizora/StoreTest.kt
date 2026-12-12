package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private class MapStorage : SettingsStorage {
    private val values = mutableMapOf<String, String?>()
    override fun get(key: String) = values[key]
    override fun set(key: String, value: String?) { values[key] = value }
}

class StoreTest {
    @get:Rule val folder = TemporaryFolder()
    private val file get() = File(folder.root, "tokizora.json")
    private fun store() = CalendarStore(AppSettings(MapStorage()), SnapshotFile(file))
    private fun task(title: String) = CalendarItem(title, ItemKind.Task, title)

    @Test
    fun changesSurviveARelaunchAndUndoIsSavedToo() {
        val first = store()
        assertTrue(first.save(task("Book tickets")))
        assertTrue(first.save(task("Pack")))
        first.undo()
        assertEquals(CalendarStore.ToastAction.Redo, first.toast?.action)
        assertEquals(listOf("Book tickets"), store().unscheduled.map { it.title })
    }

    @Test
    fun aDamagedCalendarIsKeptAside() {
        file.writeText("{ not a calendar")
        val store = store()
        assertTrue(store.isReady)
        assertEquals(true, store.toast?.isError)
        assertTrue(store.save(task("New")))
        val kept = folder.root.listFiles()!!.single { "damaged" in it.name }
        assertEquals("{ not a calendar", kept.readText())
    }

    @Test
    fun anUnreadableCalendarIsNeverOverwritten() {
        file.mkdirs() // A folder in the file's place: it exists but cannot be read.
        val store = store()
        assertFalse(store.isReady)
        assertFalse(store.save(task("x")))
        file.delete()
        store.load()
        assertTrue(store.isReady)
    }

    @Test
    fun rejectedChangesExplainThemselves() {
        val store = store()
        assertFalse(store.removeSeries(CalendarItem("ghost")))
        assertEquals("That item no longer exists.", store.toast?.text)
    }

    @Test
    fun settingsAreRemembered() {
        val storage = MapStorage()
        AppSettings(storage).apply {
            appearance = Appearance.Asazora
            alertLead = 0
            quietHoursCollapsed = false
            fixedZone = "Asia/Tokyo"
        }
        val next = AppSettings(storage)
        assertEquals(Appearance.Asazora, next.appearance)
        assertEquals(0, next.alertLead)
        assertFalse(next.quietHoursCollapsed)
        assertFalse(next.alertsOn)
        assertEquals("Asia/Tokyo", next.viewZone.id)
    }
}
