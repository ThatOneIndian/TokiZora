package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.QuietHours
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.DayFeed
import app.hoshizora.tokizora.model.FeedRow
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DayFeedTest {
    private val today = LocalDate.parse("2026-12-13")
    private val quiet = QuietHours(0, 360, false, 36.0, 0, 1536.0, 0, "")

    private fun day(date: LocalDate, busy: Boolean = false) = ProjectedDay(
        date.toString(), emptyList(), if (busy) listOf(CalendarItem("i$date", title = "x", timeMode = TimeMode.AllDay(date.toString(), date.toString()))) else emptyList(),
        emptyList(), quiet,
    )

    private fun days(from: LocalDate, count: Int, busy: Set<LocalDate> = emptySet()) = (0 until count).map { day(from.plusDays(it.toLong()), from.plusDays(it.toLong()) in busy) }

    private fun DayFeed.text() = rows(today).map { if (it is FeedRow.Day) "${it.from.dayOfMonth}" else "${it.from.dayOfMonth}-${it.to.dayOfMonth}" }

    @Test
    fun emptyRunsFoldIntoOneLineAndTodayAlwaysShows() {
        val feed = DayFeed(days(today.minusDays(2), 7, busy = setOf(today.plusDays(3))))
        // today, empty, sits inside the run of empty days around it
        assertEquals(listOf("11-12", "13", "14-15", "16", "17-17"), feed.text())
    }

    @Test
    fun aRunContinuesAcrossTheEdgeOfALoadedChunk() {
        val first = DayFeed(days(today, 4, busy = setOf(today.plusDays(1))))
        assertEquals(listOf("13", "14", "15-16"), first.text())
        val more = first.after(days(today.plusDays(4), 3, busy = setOf(today.plusDays(6))))
        assertEquals(listOf("13", "14", "15-18", "19"), more.text())
    }

    @Test
    fun earlierDaysComeInFrontInOrder() {
        val feed = DayFeed(days(today, 3, busy = setOf(today.plusDays(1))))
        val earlier = feed.before(days(today.minusDays(3), 3, busy = setOf(today.minusDays(2))))
        assertEquals(today.minusDays(3), earlier.first)
        assertEquals(today.plusDays(2), earlier.last)
        assertEquals(listOf("10", "11", "12", "13", "14", "15"), earlier.days.map { LocalDate.parse(it.date).dayOfMonth.toString() })
    }

    @Test
    fun theWindowsToAskForFollowTheLoadedDays() {
        val feed = DayFeed(days(today, 28))
        assertEquals(today.plusDays(28)..today.plusDays(55), feed.nextAfter)
        assertEquals(today.minusDays(28)..today.minusDays(1), feed.nextBefore)
        // Nothing for a long while: asks for more at once, but never beyond the two years.
        val long = DayFeed(days(today, 300))
        assertEquals(today.plusDays(300)..today.plusDays(599), long.nextAfter)
        val almost = DayFeed(days(today, 600))
        assertEquals(today.plusDays(600)..today.plusDays(729), almost.nextAfter)
    }

    @Test
    fun aDirectionStopsAfterTwoYearsOfNothing() {
        var feed = DayFeed(days(today, 28))
        assertTrue(feed.hasAfter)
        feed = feed.after(days(today.plusDays(28), 702))
        assertFalse(feed.hasAfter)
        assertTrue(feed.hasBefore)
        assertFalse(DayFeed(days(today, 28)).before(days(today.minusDays(730), 730)).hasBefore)
        // Something near the end keeps the direction going.
        assertTrue(DayFeed(days(today, 10)).after(days(today.plusDays(10), 800, busy = setOf(today.plusDays(300)))).hasAfter)
    }

    @Test
    fun reloadingKeepsTheDatesAndTheDirections() {
        val feed = DayFeed(days(today, 5), hasBefore = false)
        val fresh = feed.reloaded(days(today, 5, busy = setOf(today)))
        assertFalse(fresh.hasBefore)
        assertEquals(listOf("13", "14-17"), fresh.text())
    }
}
