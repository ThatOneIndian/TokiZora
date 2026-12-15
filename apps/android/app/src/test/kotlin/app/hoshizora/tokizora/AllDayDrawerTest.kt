package app.hoshizora.tokizora

import app.hoshizora.tokizora.ui.AllDayDrawers
import app.hoshizora.tokizora.ui.allDaySplit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AllDayDrawerTest {
    private fun items(n: Int) = (1..n).map { "item $it" }

    @Test
    fun twoOrThreeAreAllShown() {
        assertEquals(items(0) to 0, allDaySplit(items(0), false))
        assertEquals(items(2) to 0, allDaySplit(items(2), false))
        // A lone "+1 more" would hide no more than it costs to show it.
        assertEquals(items(3) to 0, allDaySplit(items(3), false))
    }

    @Test
    fun moreThanThatShowsTwoAndCountsTheRest() {
        assertEquals(items(2) to 2, allDaySplit(items(4), false))
        assertEquals(items(2) to 5, allDaySplit(items(7), false))
    }

    @Test
    fun openShowsEverythingInTheCoresOrder() {
        assertEquals(items(7) to 0, allDaySplit(items(7), true))
    }

    @Test
    fun aDrawerStaysOpenPerDay() {
        AllDayDrawers.toggle("2026-12-14")
        assertTrue(AllDayDrawers.isOpen("2026-12-14"))
        assertFalse(AllDayDrawers.isOpen("2026-12-15"))
        AllDayDrawers.toggle("2026-12-14")
        assertFalse(AllDayDrawers.isOpen("2026-12-14"))
    }
}
