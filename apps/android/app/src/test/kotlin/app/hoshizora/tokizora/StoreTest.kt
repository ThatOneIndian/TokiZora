package app.hoshizora.tokizora

import org.junit.Assert.assertNull
import app.hoshizora.tokizora.core.isTrip
import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

internal class MapStorage : SettingsStorage {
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

    @Test
    fun changingAndEndingASeriesFromOneOccurrenceOn() {
        val store = store()
        store.settings.fixedZone = "UTC"
        val time = TimeMode.FixedUtc("2026-12-07T09:00:00Z", "2026-12-07T10:00:00Z")
        assertTrue(store.save(CalendarItem("s", title = "Standup", timeMode = time, rrule = "FREQ=DAILY", originTz = "UTC")))
        fun shown() = store.range(LocalDate.parse("2026-12-07"), LocalDate.parse("2026-12-10"))!!.days.flatMap { it.timedItems }.map { it.startLabel }
        fun on(day: String) = LocalDate.parse(day).let { store.range(it, it)!!.days[0].timedItems[0].item }

        val draft = store.draft(on("2026-12-09"))
        assertEquals("FREQ=DAILY", draft.item.rrule)
        assertTrue(store.save(store.adjusted(draft.item, 60, 0)!!, draft.original, SeriesScope.Following))
        assertEquals(listOf("09:00", "09:00", "10:00", "10:00"), shown())

        assertTrue(store.removeFollowing(on("2026-12-10")))
        assertEquals(3, shown().size)
        store.undo()
        assertEquals(4, shown().size)
        val log = store.searchLog("stand")
        assertTrue((log.last + log.upcoming).isNotEmpty() && (log.last + log.upcoming).all { it.isRepeating })
        assertTrue(store.searchLog(" ").let { it.last.isEmpty() && it.upcoming.isEmpty() && it.open.isEmpty() })
    }

    @Test
    fun exportedFilesComeBackAsTheirOwnCalendar() {
        val store = store()
        store.settings.fixedZone = "UTC"
        assertTrue(store.save(CalendarItem("s", title = "Tea, with Mei", timeMode = TimeMode.FloatingLocal("2026-12-07T09:00:00", "2026-12-07T10:00:00"), rrule = "FREQ=DAILY")))
        assertTrue(store.save(task("Pack")))
        val file = store.export()!!.text
        assertEquals("Tea-with-Mei.ics", store.export(item = "s")?.fileName)

        assertTrue(store.importIcs(file))
        assertEquals("Added “Tokizora”.", store.toast?.text)
        assertEquals(listOf("Personal" to 2, "Tokizora" to 2), store.calendars.map { it.layer.displayName to it.count })
        fun shown() = store.day(LocalDate.parse("2026-12-09"), 60.0, 40.0)!!.timedItems.map { it.item.copies.size }
        // The same events in two calendars show once, with the other calendar named.
        assertEquals(listOf(1), shown())
        val imported = store.calendars[1].layer
        assertTrue(store.setShown(imported, false))
        assertEquals(listOf(0), shown())
        assertTrue(store.removeCalendar(imported))
        assertEquals(1, store.calendars.size)
        store.undo()
        assertEquals(2, store.calendars[1].count)

        assertTrue(store.importIcs(file))
        assertEquals("Nothing new in “Tokizora”.", store.toast?.text)
        assertFalse(store.importIcs("hello"))
        assertEquals("That isn’t a calendar (.ics) file.", store.toast?.text)
    }

    @Test
    fun calendarsCanBeMadeRenamedAndFilled() {
        val store = store()
        assertTrue(store.saveCalendar(null, " Japan Trip ", "#E684A7"))
        val trip = store.calendars.first { it.layer.name == "Japan Trip" }.layer
        assertTrue(store.nameProblem("japan trip", null) != null)
        assertEquals(null, store.nameProblem("Japan Trip", trip))

        assertTrue(store.save(task("Pack")))
        val item = store.searchLog("Pack").let { it.last + it.upcoming + it.open }.first().item!!
        val draft = store.draft(item)
        assertEquals(listOf("Personal", "Japan Trip"), store.choices(draft).map { it.displayName })
        assertTrue(store.save(draft.copy(item = draft.item.copy(calendarId = trip.id)).build()))
        assertEquals(1, store.calendars.first { it.layer.id == trip.id }.count)

        assertTrue(store.saveCalendar(trip, "Kyoto", null))
        assertEquals(emptyMap<String, String>(), store.layerColors)
        store.undo()
        assertEquals(mapOf(trip.id to "#E684A7"), store.layerColors)

        val series = CalendarItem("s", title = "Tea", timeMode = TimeMode.AllDay("2026-12-07", "2026-12-07"), rrule = "FREQ=DAILY")
        assertTrue(store.save(series))
        assertEquals(emptyList<Any>(), store.choices(store.draft(series)))
    }

    @Test
    fun openTimesMissWhatIsOnTheCalendar() {
        val store = store()
        store.settings.fixedZone = "UTC"
        val tomorrow = LocalDate.now(java.time.ZoneOffset.UTC).plusDays(1)
        val options = FindTimeOptions(weekdaysOnly = false, days = 2, otherTz = "Asia/Kolkata", buffers = Buffers(travelMin = 30))
        assertTrue(store.save(CalendarItem("a", title = "Workshop", timeMode = TimeMode.FixedUtc("${tomorrow}T04:00:00Z", "${tomorrow}T10:00:00Z"))))
        val first = store.findTime(options).first { it.date == tomorrow.toString() }
        assertEquals("10:30", first.startLabel)
        assertEquals("16:00", first.other?.startLabel)
        assertTrue(store.save(CalendarItem("b", title = "More", timeMode = TimeMode.FixedUtc("${tomorrow}T10:00:00Z", "${tomorrow}T20:00:00Z"))))
        assertEquals(emptyList<String>(), store.findTime(options).map { it.date }.filter { it == tomorrow.toString() })
    }

    @Test
    fun aLateAlertMovesWhatMayMoveAndSaysWhatStayed() {
        val store = store()
        store.settings.fixedZone = "UTC"
        fun add(id: String, start: String, end: String, flexible: Boolean?) =
            assertTrue(store.save(CalendarItem(id, title = id, isFlexible = flexible, timeMode = TimeMode.FixedUtc(start, end))))
        add("earlier", "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z", true)
        add("call", "2026-12-12T13:00:00Z", "2026-12-12T14:00:00Z", true)
        add("gym", "2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z", true)
        add("dinner", "2026-12-12T19:00:00Z", "2026-12-12T20:00:00Z", null)
        add("night", "2026-12-13T00:05:00Z", "2026-12-13T01:00:00Z", true)
        val start = Instant.parse("2026-12-12T13:00:00Z")
        // Answered five minutes after the call began: the call still moves; the fixed dinner stays, and the gym
        // that would run into it stays too.
        val late = store.runLate(15, start, now = start.plusSeconds(300))!!
        fun startOf(id: String) = (store.stored(id)!!.timeMode as TimeMode.FixedUtc).startUtc
        assertEquals(listOf("call"), late.moved.map { it.title })
        assertEquals("dinner", late.stoppedBy?.title)
        assertEquals(listOf("2026-12-12T09:00:00Z", "2026-12-12T13:15:00Z", "2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z"), listOf("earlier", "call", "gym", "dinner").map(::startOf))
        assertEquals(late.summary, store.toast?.text)
        assertEquals(CalendarStore.ToastAction.Undo, store.toast?.action)
        assertEquals(late.summary, Alerts.lateText(late))
        // One undo takes everything back.
        store.undo()
        assertEquals("2026-12-12T13:00:00Z", startOf("call"))
        assertEquals("2026-12-12T18:00:00Z", startOf("gym"))
        // The evening before: only the next day moves.
        assertEquals(1, store.runLate(30, Instant.parse("2026-12-13T00:05:00Z"), now = Instant.parse("2026-12-12T23:55:00Z"))!!.moved.size)
        assertEquals("2026-12-13T00:35:00Z", startOf("night"))
    }

    @Test
    fun runningLateWithNothingThatMayMoveIsAPlainNote() {
        val store = store()
        store.settings.fixedZone = "UTC"
        assertTrue(store.save(CalendarItem("call", title = "call", timeMode = TimeMode.FixedUtc("2026-12-12T13:00:00Z", "2026-12-12T14:00:00Z"))))
        val late = store.runLate(15, Instant.parse("2026-12-12T12:00:00Z"))!!
        assertTrue(late.moved.isEmpty())
        assertEquals(late.summary, store.toast?.text)
        assertNull(store.toast?.action)
        assertEquals("2026-12-12T13:00:00Z", (store.stored("call")!!.timeMode as TimeMode.FixedUtc).startUtc)
    }

    @Test
    fun movingEverythingStillMovesFixedPlans() {
        val store = store()
        store.settings.fixedZone = "UTC"
        assertTrue(store.save(CalendarItem("call", title = "call", timeMode = TimeMode.FixedUtc("2026-12-12T13:00:00Z", "2026-12-12T14:00:00Z"))))
        assertTrue(store.moveEverything(30, now = Instant.parse("2026-12-12T12:00:00Z")))
        assertEquals("2026-12-12T13:30:00Z", (store.stored("call")!!.timeMode as TimeMode.FixedUtc).startUtc)
    }

    @Test
    fun aTripOpensAsAPlanByDay() {
        val store = store()
        store.settings.fixedZone = "UTC"
        val trip = CalendarItem("trip", kind = ItemKind.Context, title = "Kyoto", timeMode = TimeMode.AllDay("2030-04-01", "2030-04-03"))
        assertTrue(store.save(trip))
        assertTrue(store.save(CalendarItem("museum", title = "Museum", timeMode = TimeMode.FixedUtc("2030-04-02T10:00:00Z", "2030-04-02T12:00:00Z"))))
        val plan = store.tripPlan("trip")!!
        assertEquals(listOf(0, 1, 0), plan.days.map { it.entries.size })
        assertEquals("10:00", plan.days[1].entries[0].startLabel)
        assertTrue(plan.summary, plan.summary.startsWith("3 days · starts in ") && plan.summary.endsWith(" · 2 days still open"))
        assertTrue(trip.isTrip)
        assertFalse(trip.copy(timeMode = TimeMode.AllDay("2030-04-01", "2030-04-01")).isTrip)
        store.remove(trip)
        assertNull(store.tripPlan("trip"))
    }

    @Test
    fun aDuplicateIsANewItemWithoutTheRepeat() {
        val store = store()
        store.settings.fixedZone = "UTC"
        val gym = CalendarItem("gym", title = "Gym", timeMode = TimeMode.FixedUtc("2030-04-02T10:00:00Z", "2030-04-02T11:00:00Z"), rrule = "FREQ=DAILY")
        assertTrue(store.save(gym))
        val copy = store.duplicate(gym)!!
        assertTrue(copy.isNew && copy.item.id != "gym")
        assertTrue(store.save(copy.build()))
        val saved = store.stored(copy.item.id)!!
        assertEquals(gym.timeMode, saved.timeMode)
        assertNull(saved.rrule)
        assertEquals("FREQ=DAILY", store.stored("gym")?.rrule)
    }
}
