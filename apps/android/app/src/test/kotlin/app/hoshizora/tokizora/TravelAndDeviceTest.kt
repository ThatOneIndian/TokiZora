package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.DeviceContent
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TravelMode
import app.hoshizora.tokizora.core.TravelOrigin
import app.hoshizora.tokizora.core.TravelPlan
import app.hoshizora.tokizora.core.TravelSettings
import app.hoshizora.tokizora.core.isFromDevice
import app.hoshizora.tokizora.core.toInstant
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.DeviceCalendars
import app.hoshizora.tokizora.model.DeviceRead
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.LocalDate
import java.time.YearMonth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TravelAndDeviceTest {
    @get:Rule val folder = TemporaryFolder()
    private val file get() = File(folder.root, "tokizora.json")
    private fun store() = CalendarStore(AppSettings(MapStorage()).apply { fixedZone = "UTC" }, SnapshotFile(file))

    private fun CalendarStore.tomorrow(id: String, hour: Int, location: String = ""): CalendarItem {
        val day = today.plusDays(1)
        return CalendarItem(id, title = id, location = location, timeMode = TimeMode.FixedUtc("${day}T$hour:00:00Z", "${day}T${hour + 1}:00:00Z"))
    }

    private fun CalendarStore.shown() = range(today.plusDays(1), today.plusDays(1))!!.days[0].timedItems

    @Test
    fun monthsAreWholeWeeks() {
        fun grid(month: String) = store().month(YearMonth.parse(month))!!.days.map { it.date }.let { it.first() + " " + it.last() }
        assertEquals("2026-11-30 2027-01-03", grid("2026-12"))
        // February 2027 fits in four weeks exactly, August 2026 needs six.
        assertEquals("2027-02-01 2027-02-28", grid("2027-02"))
        assertEquals("2026-07-27 2026-09-06", grid("2026-08"))
    }

    @Test
    fun travelIsWorkedOutOnSaveAndSharesTheUndoStep() {
        val store = store()
        store.setTravel(TravelSettings(enabled = true, homeAddress = "Home"))
        assertNull(store.toast)
        val draft = ItemDraft.of(store.tomorrow("Lunch", 12, "Office"), isNew = true, zone = store.settings.viewZone).copy(travel = TravelPlan(TravelMode.Walking))
        assertTrue(store.save(draft.build(), draft.travelChange))
        // The same minutes as demo_minutes_match_the_web in the core.
        assertEquals(68, store.shown().single().travelAuto?.minutes)
        assertEquals(68, store.shown().single().travelWing?.durationMin)

        val again = store.draft(store.shown().single().item)
        assertEquals("From home", again.travel?.estimate?.originLabel)
        assertNull(again.travelChange)
        val byBike = again.copy(travel = again.travel?.copy(mode = TravelMode.Cycling, origin = TravelOrigin.Custom("  ")))
        assertEquals(TravelPlan(TravelMode.Cycling), byBike.travelChange?.plan)
        assertEquals(68, store().travel.plans["Lunch"]?.estimate?.minutes)

        store.undo()
        assertTrue(store.shown().isEmpty())
        assertTrue(store.travel.plans.isEmpty())
    }

    @Test
    fun anEventWithoutAStartingPlaceIsNamed() {
        val store = store()
        store.setTravel(TravelSettings(enabled = true))
        store.save(store.tomorrow("Lunch", 12, "Office"), Engine.TravelChange("Lunch", TravelPlan(TravelMode.Driving)))
        assertEquals(setOf("Lunch"), store.noOrigin)
    }

    @Test
    fun deviceEventsShowButAreNotSaved() {
        val store = store()
        store.save(store.tomorrow("Mine", 10))
        val dentist = store.tomorrow("device:7@1-2", 14).copy(calendarId = "device:3")
        store.setDevice(DeviceRead(content = DeviceContent(listOf(Layer("device:3", "Work", "#123456")), listOf(dentist))))
        assertEquals(listOf(false, true), store.shown().map { it.readOnly })
        assertEquals(listOf("local"), store.calendars.map { it.layer.id })
        store.save(store.tomorrow("Later", 18))
        assertEquals(3, store.shown().size)
        assertFalse("device:" in file.readText())

        store.setDevice(DeviceRead())
        assertEquals(2, store.shown().size)
    }

    @Test
    fun readingEventsOfThePhonesCalendar() {
        fun ms(text: String) = text.toInstant().toEpochMilli()
        val fixed = DeviceCalendars.item(7, 3, ms("2026-12-12T17:00:00Z"), ms("2026-12-12T18:00:00Z"), false, "Dentist", "Main St", null)
        assertEquals(TimeMode.FixedUtc("2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z"), fixed.timeMode)
        assertEquals("Main St", fixed.location)
        assertEquals("device:3", fixed.calendarId)
        assertTrue(fixed.isFromDevice)
        val trip = DeviceCalendars.item(8, 3, ms("2026-12-12T00:00:00Z"), ms("2026-12-14T00:00:00Z"), true, null, null, null)
        assertEquals(TimeMode.AllDay("2026-12-12", "2026-12-13"), trip.timeMode)
        val empty = DeviceCalendars.item(9, 3, ms("2026-12-12T00:00:00Z"), ms("2026-12-12T00:00:00Z"), true, null, null, null)
        assertEquals(TimeMode.AllDay("2026-12-12", "2026-12-12"), empty.timeMode)
    }
}
