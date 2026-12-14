package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.DeviceLocale
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EnginePreferences
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.clockOfMinute
import app.hoshizora.tokizora.core.hourLabel
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.weekStart
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.DeviceLocales
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Real engine and real files: the first day of the week and the clock, in every place that shows them. */
class WeekAndClockTest {
    @get:Rule val folder = TemporaryFolder()
    private val file get() = File(folder.root, "tokizora.json")
    private var phone = DeviceLocale()
    private var saved = 0
    private fun store() = CalendarStore(AppSettings(MapStorage()).apply { fixedZone = "UTC" }, SnapshotFile(file), { phone }) { saved++ }

    private val december = YearMonth.of(2026, 12)
    private val thursday = Instant.parse("2026-12-10T16:00:00Z")

    private fun firstCells(store: CalendarStore) = store.month(december)!!.days.take(7).map { LocalDate.parse(it.date) }

    private fun nextWeek(store: CalendarStore): String =
        store.parse("Pottery next week", thursday)!!.tokens.first { it.kind == "date" }.label.removePrefix("Next week (").removeSuffix(")")

    @Test
    fun monthHeaderFirstCellWeekStripAndNextWeekAgreeForEachStartDay() {
        for ((start, first, next, header) in listOf(
            Row(WeekStart.Monday, "2026-11-30", "2026-12-14", "Mon Tue Wed Thu Fri Sat Sun"),
            Row(WeekStart.Sunday, "2026-11-29", "2026-12-13", "Sun Mon Tue Wed Thu Fri Sat"),
            Row(WeekStart.Saturday, "2026-11-28", "2026-12-12", "Sat Sun Mon Tue Wed Thu Fri"),
        )) {
            phone = DeviceLocale(weekStart = start)
            val store = store()
            val days = store.month(december)!!.days
            assertEquals("$start", first, days.first().date)
            assertEquals("$start", 35, days.size)
            assertEquals("$start", header, firstCells(store).joinToString(" ") { it.text("EEE") })
            // The strip above a day is the row of the month grid that holds that day.
            val day = LocalDate.parse("2026-12-10")
            assertEquals("$start", days.map { LocalDate.parse(it.date) }.chunked(7).first { day in it }.first(), day.weekStart(store.weekStart))
            assertEquals("$start", next, nextWeek(store))
            // What a widget draws comes from an engine of its own, started the same way.
            val widget = Engine().apply { setDeviceLocale(phone) }.month(december, ZoneId.of("UTC")).days
            assertEquals("$start", days.map { it.date }, widget.map { it.date })
        }
    }

    private data class Row(val start: WeekStart, val first: String, val next: String, val header: String)

    @Test
    fun theUsersChoiceBeatsThePhoneIsKeptAndCanBeUndone() {
        phone = DeviceLocale(weekStart = WeekStart.Sunday)
        val store = store()
        assertNull(store.preferences.weekStart)
        assertEquals(WeekStart.Sunday, store.weekStart)
        store.setWeekStart(WeekStart.Saturday)
        assertNull("like the travel switch, no toast", store.toast)
        assertEquals("2026-11-28", store.month(december)!!.days.first().date)
        assertEquals("2026-12-12", nextWeek(store))
        // Kept with the calendar; what the phone said is not.
        assertEquals(WeekStart.Saturday, store().weekStart)
        phone = DeviceLocale(weekStart = WeekStart.Monday)
        assertEquals(WeekStart.Saturday, store().weekStart)
        store.undo()
        assertEquals(WeekStart.Sunday, store.weekStart)
        assertEquals("2026-11-29", store.month(december)!!.days.first().date)
        store.setWeekStart(WeekStart.Monday)
        store.setWeekStart(null)
        assertNull(store.preferences.weekStart)
        assertEquals(WeekStart.Sunday, store.weekStart)
        // The phone changed its mind while the app was open.
        store.refreshToday()
        assertEquals(WeekStart.Monday, store.weekStart)
        assertEquals("2026-11-30", store.month(december)!!.days.first().date)
    }

    @Test
    fun theClockOfThePhoneShapesEveryLabel() {
        val tomorrow = LocalDate.now(ZoneId.of("UTC")).plusDays(2)
        val item = CalendarItem("dentist", title = "Dentist", timeMode = TimeMode.FixedUtc("${tomorrow}T14:30:00Z", "${tomorrow}T15:30:00Z"))
        val store = store()
        assertTrue(store.save(item))
        fun label() = store.day(tomorrow, 64.0, 36.0)!!.timedItems.single().let { it.startLabel + "–" + it.endLabel }
        fun alertTitle() = Engine.fromSnapshot(file.readText()).apply { setDeviceLocale(phone) }
            .alerts(ZoneId.of("UTC"), 5, 4).single().let(Alerts::title)

        assertEquals("14:30–15:30", label())
        assertEquals("Dentist · 14:30", alertTitle())

        phone = DeviceLocale(hour12 = true)
        val before = store.revision
        val calls = saved
        store.refreshToday()
        assertNotEquals("the screens redraw", before, store.revision)
        assertEquals("alerts and widgets redraw", calls + 1, saved)
        assertEquals("2:30 PM–3:30 PM", label())
        assertEquals("Dentist · 2:30 PM", alertTitle())
        assertTrue(store.hour12)

        // The same answer again changes nothing.
        val revision = store.revision
        store.refreshToday()
        assertEquals(revision, store.revision)
        assertEquals(calls + 1, saved)
    }

    @Test
    fun aRestartStartsTheNewEngineWithTheClockToo() {
        phone = DeviceLocale(hour12 = true)
        val first = store()
        val tomorrow = LocalDate.now(ZoneId.of("UTC")).plusDays(1)
        first.save(CalendarItem("a", title = "A", timeMode = TimeMode.FixedUtc("${tomorrow}T00:00:00Z", "${tomorrow}T09:05:00Z")))
        assertEquals("12:00 AM", store().day(tomorrow, 64.0, 36.0)!!.timedItems.single().startLabel)
        assertEquals("9:05 AM", store().day(tomorrow, 64.0, 36.0)!!.timedItems.single().endLabel)
    }

    @Test
    fun otherPreferencesSurviveAnEditOfOne() {
        val engine = Engine()
        assertNull(engine.editPreferences { it })
        engine.editPreferences { it.copy(syncLocalOnlyItems = true, defaultRecurrenceTzMode = "followCurrent", weekStart = WeekStart.Saturday, holidays = listOf("jp"), skyCity = "tokyo", goldenAboveHorizon = true, showEveryCopy = true) }
        engine.editPreferences { it.copy(holidays = listOf("jp", "us")) }
        val all = EnginePreferences(true, "followCurrent", WeekStart.Saturday, listOf("jp", "us"), "tokyo", goldenAboveHorizon = true, showEveryCopy = true)
        assertEquals(all, engine.preferences())
        engine.editPreferences { it.copy(weekStart = null) }
        assertEquals(all.copy(weekStart = null), engine.preferences())
        // It all comes back with the saved calendar.
        assertEquals(all.copy(weekStart = null), Engine.fromSnapshot(engine.snapshot()).preferences())
        // The class keeps up with the list the engine edit relies on.
        val encoded = Json { encodeDefaults = true; explicitNulls = false }.encodeToJsonElement(all).jsonObject
        assertEquals(EnginePreferences.FIELDS, encoded.keys)
    }

    @Test
    fun theWeekStartOfThePhoneCountsOnlyAsSundayMondayOrSaturday() {
        assertEquals(WeekStart.Sunday, DeviceLocales.weekStart("sun", Locale.GERMANY))
        assertEquals(WeekStart.Saturday, DeviceLocales.weekStart("sat", Locale.US))
        assertEquals(WeekStart.Monday, DeviceLocales.weekStart("mon", Locale.US))
        // Another day counts as Monday.
        assertEquals(WeekStart.Monday, DeviceLocales.weekStart("fri", Locale.US))
        // No opinion: the language's habit.
        assertEquals(WeekStart.Sunday, DeviceLocales.weekStart("", Locale.US))
        assertEquals(WeekStart.Monday, DeviceLocales.weekStart("", Locale.UK))
    }

    @Test
    fun timesAreWrittenInEitherClock() {
        assertEquals("12:00 AM", clockOfMinute(0, true))
        assertEquals("12:00 AM", clockOfMinute(1440, true))
        assertEquals("24:00", clockOfMinute(1440, false))
        assertEquals("12:30 PM", clockOfMinute(12 * 60 + 30, true))
        assertEquals("11:59 PM", clockOfMinute(23 * 60 + 59, true))
        assertEquals("2 PM", hourLabel(14, true))
        assertEquals("12 AM", hourLabel(0, true))
        assertEquals("12 PM", hourLabel(12, true))
        assertEquals("14:00", hourLabel(14, false))
        assertEquals("09:00", hourLabel(9, false))
        val at = LocalDateTime.parse("2026-12-12T14:05:00")
        assertEquals("2:05 PM", at.clock(true))
        assertEquals("14:05", at.clock(false))
        // An ordinary space, not the narrow one newer locale data puts there.
        assertFalse(at.clock(true).any { it.isWhitespace() && it != ' ' })
    }
}
