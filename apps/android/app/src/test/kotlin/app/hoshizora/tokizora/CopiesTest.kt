package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemCopy
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.Copies
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CopiesTest {
    @get:Rule val folder = TemporaryFolder()

    private fun copy(name: String) = ItemCopy("i-$name", "c-$name", name, null)

    @Test
    fun theOtherCalendarsAreNamedAndOnlyThreeGetAStrip() {
        assertNull(Copies.note(emptyList(), emptyMap()))
        assertEquals("Also in Work", Copies.note(listOf(copy("Work")), emptyMap()))
        assertEquals("Also in Work, Family", Copies.note(listOf(copy("Work"), copy("Family")), emptyMap()))
        // The app's name for a calendar wins over what the core handed out.
        assertEquals("Also in Office", Copies.note(listOf(copy("Work")), mapOf("c-Work" to "Office")))
        assertEquals(listOf("A", "B", "C"), Copies.strips(listOf("A", "B", "C", "D").map(::copy)).map { it.calendarName })
    }

    @Test
    fun anImportedCopyIsNamedAfterItsCalendarAndTheShownOneIsNotNamed() {
        val store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json")))
        val day = store.today
        assertTrue(store.save(CalendarItem("t1", title = "Team lunch", timeMode = TimeMode.AllDay(day.toString(), day.toString()))))
        assertTrue(store.importIcs(store.export()!!.text))
        val shown = store.range(day, day)!!.days.single().allDayItems.single()
        assertEquals("local", shown.calendarId)
        val imported = shown.copies.single().calendarId
        assertEquals("Tokizora", store.calendarNames[imported])
        assertEquals("Also in Tokizora", Copies.note(shown.copies, store.calendarNames))
    }

    @Test
    fun theSwitchShowsEveryCopyInsteadOfOne() {
        val store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json")))
        store.settings.fixedZone = "UTC"
        assertTrue(store.save(CalendarItem("s", title = "Tea", timeMode = TimeMode.FloatingLocal("2026-12-09T09:00:00", "2026-12-09T10:00:00"))))
        assertTrue(store.importIcs(store.export()!!.text))
        fun shown() = store.day(LocalDate.parse("2026-12-09"), 60.0, 40.0)!!.timedItems.map { it.item.copies.size }
        assertEquals(listOf(1), shown())
        store.setShowEveryCopy(true)
        assertEquals(listOf(0, 0), shown())
        store.setShowEveryCopy(false)
        assertEquals(listOf(1), shown())
    }
}
