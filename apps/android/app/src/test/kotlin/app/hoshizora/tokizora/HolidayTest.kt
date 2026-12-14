package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.DeviceLocale
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.isHoliday
import app.hoshizora.tokizora.core.isOutside
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Real engine and real files: Japanese and US holidays, switched on and off like a calendar. */
class HolidayTest {
    @get:Rule val folder = TemporaryFolder()
    private val file get() = File(folder.root, "tokizora.json")
    private fun store() = CalendarStore(AppSettings(MapStorage()).apply { fixedZone = "UTC" }, SnapshotFile(file))
    private val cultureDay = LocalDate.parse("2026-11-03")

    private fun CalendarStore.allDay(day: LocalDate = cultureDay) = range(day, day)!!.days.single().allDayItems

    @Test
    fun theyAreOffUntilSwitchedOnAndUndoable() {
        val store = store()
        assertEquals(listOf("jp", "us"), store.holidayCalendars.map { it.country })
        assertTrue(store.holidayCalendars.none { it.isOn })
        assertTrue(store.allDay().isEmpty())

        store.setHolidays(setOf("jp"))
        assertNull("the switch shows what happened", store.toast)
        assertEquals(listOf(true, false), store.holidayCalendars.map { it.isOn })
        assertEquals(listOf("Culture Day"), store.allDay().map { it.title })

        store.undo()
        assertTrue(store.allDay().isEmpty())
        assertTrue(store.holidayCalendars.none { it.isOn })
        store.redo()
        assertEquals(1, store.allDay().size)

        // The same choice again is not an undo step.
        store.setHolidays(setOf("jp"))
        store.undo()
        assertTrue(store.allDay().isEmpty())
    }

    @Test
    fun aHolidayHasBothNamesAndSharesItsDayWithOwnAllDayItems() {
        val store = store()
        store.save(CalendarItem("mine", title = "Pottery day", timeMode = TimeMode.AllDay("2026-11-03", "2026-11-03")))
        store.setHolidays(setOf("jp", "us"))
        val items = store.allDay()
        val holiday = items.single { it.isHoliday }
        assertEquals("Culture Day", holiday.title)
        assertEquals("文化の日", holiday.notes)
        assertTrue(items.any { it.id == "mine" })
        assertEquals("Holidays · Japan", store.holidayCalendars.first { it.country == "jp" }.name)
        assertTrue(holiday.isOutside)
        // The US ones have no second name.
        assertEquals("", store.allDay(LocalDate.parse("2026-11-26")).single { it.isHoliday }.notes)
    }

    @Test
    fun theChoiceSurvivesARestartAndKeepsOtherPreferences() {
        val first = store()
        first.setWeekStart(WeekStart.Saturday)
        first.setHolidays(setOf("us", "jp"))
        val second = store()
        assertEquals(listOf("jp", "us"), second.preferences.holidays)
        assertEquals(WeekStart.Saturday, second.preferences.weekStart)
        assertEquals(1, second.allDay().size)
        second.setHolidays(emptySet())
        assertEquals(WeekStart.Saturday, second.preferences.weekStart)
    }

    @Test
    fun theyAreNeverSavedExportedCountedOrOffered() {
        val store = store()
        store.save(CalendarItem("mine", title = "Pottery", timeMode = TimeMode.AllDay("2026-11-03", "2026-11-03")))
        store.saveCalendar(null, "Trips", null)
        store.setHolidays(setOf("jp", "us"))
        assertEquals(1, store.export()!!.count)
        assertEquals(1, store.calendars.sumOf { it.count })
        assertTrue(store.calendars.none { it.layer.id.startsWith("holidays:") })
        assertTrue(store.unscheduled.isEmpty())
        val engine = Engine.fromSnapshot(file.readText())
        assertEquals(1, engine.items().size)
        val backup = engine.exportBackup(ZoneId.of("UTC"), 0L)
        assertEquals(1, backup.summary.eventCount)
        val draft = ItemDraft.of(store.allDay().first { !it.isHoliday }, isNew = false, zone = ZoneId.of("UTC"))
        assertTrue(store.choices(draft).none { it.id.startsWith("holidays:") })
        assertTrue(store.choices(draft).size >= 2)
    }

    @Test
    fun theyCannotBeChangedThroughTheStore() {
        val store = store()
        store.setHolidays(setOf("jp"))
        val holiday = store.allDay().single()
        assertFalse(store.save(holiday.copy(title = "Mine")))
        assertEquals(true, store.toast?.isError)
        assertFalse(store.save(holiday.copy(isCompleted = true)))
        assertFalse(store.toggleDone(holiday))
        assertFalse(store.remove(holiday))
        assertFalse(store.removeSeries(holiday))
        assertFalse(store.save(holiday.copy(id = "holidays:jp:x", kind = ItemKind.Event, calendarId = "holidays:jp")))
        assertEquals("Culture Day", store.allDay().single().title)
        // A copy is the user's own.
        val copy = store.duplicate(holiday)!!
        assertEquals("local", copy.item.calendarId)
        assertTrue(store.save(copy.build()))
        // Both are the same day with the same name, so they show once, as the user's.
        assertEquals("local" to listOf("holidays:jp"), store.allDay().single().let { it.calendarId to it.copies.map { copy -> copy.calendarId } })
    }
}
