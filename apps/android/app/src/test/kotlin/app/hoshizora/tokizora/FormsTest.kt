package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The form-side features of section 2: free times as text, alerts per calendar, countdowns, shortcuts, templates. */
class FormsTest {
    @get:Rule val folder = TemporaryFolder()
    private fun store() = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json"))).also { it.settings.fixedZone = "UTC" }

    @Test
    fun freeTimesAreTextForEveryResultShown() {
        val store = store()
        val times = store.findTime(FindTimeOptions(days = 14, weekdaysOnly = false))
        val text = store.freeTimesText(times)!!
        assertTrue(text, times.first().startLabel in text)
        assertEquals(null, store.freeTimesText(emptyList()))
        // A second zone adds its hours to the text.
        val other = store.freeTimesText(store.findTime(FindTimeOptions(days = 14, otherTz = "America/New_York")), "America/New_York")!!
        assertTrue(other, " ET)" in other)
        assertNull(store.toast)
    }
}
