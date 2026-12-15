package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.SnapshotFile
import java.io.File
import app.hoshizora.tokizora.model.InsightsRange
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class InsightsRangeTest {
    @get:Rule val folder = TemporaryFolder()
    private val day = LocalDate.of(2026, 12, 16)

    @Test
    fun aWeekFollowsTheWeekStartAndAMonthIsWhole() {
        val monday = InsightsRange.of(true, day, WeekStart.Monday)
        assertEquals(LocalDate.of(2026, 12, 14) to LocalDate.of(2026, 12, 20), monday.start to monday.end)
        val sunday = InsightsRange.of(true, day, WeekStart.Sunday)
        assertEquals(LocalDate.of(2026, 12, 13) to LocalDate.of(2026, 12, 19), sunday.start to sunday.end)
        val month = InsightsRange.of(false, day, WeekStart.Monday)
        assertEquals(LocalDate.of(2026, 12, 1) to LocalDate.of(2026, 12, 31), month.start to month.end)
    }

    @Test
    fun arrowsMoveByWholeRangesAndNothingLiesAheadOfToday() {
        val week = InsightsRange.of(true, day, WeekStart.Monday)
        assertEquals(LocalDate.of(2026, 12, 7), InsightsRange.moved(true, week, -1, WeekStart.Monday).start)
        assertEquals(LocalDate.of(2026, 11, 1), InsightsRange.moved(false, InsightsRange.of(false, day, WeekStart.Monday), -1, WeekStart.Monday).start)
        assertTrue(InsightsRange.isCurrentOrLater(week, day))
        assertFalse(InsightsRange.isCurrentOrLater(InsightsRange.moved(true, week, -1, WeekStart.Monday), day))
    }

    @Test
    fun titlesAndSpokenBarsArePlain() {
        assertEquals("Dec 14 – 20", InsightsRange.title(true, InsightsRange.of(true, day, WeekStart.Monday)))
        assertEquals("Nov 30 – Dec 6", InsightsRange.title(true, InsightsRange.of(true, LocalDate.of(2026, 12, 2), WeekStart.Monday)))
        assertEquals("December 2026", InsightsRange.title(false, InsightsRange.of(false, day, WeekStart.Monday)))
        assertEquals("Wednesday, December 16, 5 h 30 min", InsightsRange.spoken(day, "5 h 30 min"))
        assertEquals("Wednesday, December 16, nothing planned", InsightsRange.spoken(day, ""))
    }

    @Test
    fun theMainCalendarIsCalledAsInCalendarsNotByItsId() {
        val store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(File(folder.root, "tokizora.json")))
        store.settings.fixedZone = "UTC"
        assertTrue(store.save(CalendarItem("a", title = "Review", timeMode = TimeMode.FixedUtc("2026-12-16T10:00:00Z", "2026-12-16T11:00:00Z"))))
        // The core only knows the id of a calendar that is not stored yet, so the page names it from the app's list.
        val calendar = store.insights(day, day)!!.calendars.single()
        assertEquals("Personal", store.calendarNames[calendar.calendarId])
    }
}
