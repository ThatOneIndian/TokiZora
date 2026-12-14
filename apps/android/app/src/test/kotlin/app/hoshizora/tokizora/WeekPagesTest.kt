package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.ui.weekDays
import app.hoshizora.tokizora.ui.weekPageShows
import app.hoshizora.tokizora.ui.weekPageStart
import app.hoshizora.tokizora.ui.weekPageStartAt
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WeekPagesTest {
    private val sunday = LocalDate.parse("2026-12-13")

    @Test
    fun threeDaysUprightSevenWhenWide() {
        assertEquals(3, weekDays(isWide = false))
        assertEquals(7, weekDays(isWide = true))
    }

    @Test
    fun sevenDaysBeginOnTheUsersWeekStartAndThreeOnTheChosenDay() {
        assertEquals(LocalDate.parse("2026-12-07"), weekPageStart(sunday, 7, WeekStart.Monday))
        assertEquals(sunday, weekPageStart(sunday, 7, WeekStart.Sunday))
        assertEquals(LocalDate.parse("2026-12-12"), weekPageStart(sunday, 7, WeekStart.Saturday))
        assertEquals(sunday, weekPageStart(sunday, 3, WeekStart.Monday))
    }

    @Test
    fun pagesGoByTheirOwnLength() {
        assertEquals(sunday.plusDays(3), weekPageStartAt(sunday, 1, 3))
        assertEquals(sunday.minusDays(14), weekPageStartAt(sunday, -2, 7))
        assertTrue(weekPageShows(sunday, 3, sunday.plusDays(2)))
        assertFalse(weekPageShows(sunday, 3, sunday.plusDays(3)))
        assertFalse(weekPageShows(sunday, 3, sunday.minusDays(1)))
    }
}
