package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.YearPlan
import app.hoshizora.tokizora.model.YearLayout
import java.time.LocalDate
import java.time.YearMonth
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class YearLayoutTest {
    private val december = YearMonth.of(2026, 12)

    @Test
    fun aMonthIsRowsOfSevenFromTheWeekStart() {
        val monday = YearLayout.weeks(december, WeekStart.Monday)
        assertEquals(5, monday.size)
        assertNull(monday[0][0])
        assertEquals(LocalDate.of(2026, 12, 1), monday[0][1])
        assertEquals(LocalDate.of(2026, 12, 31), monday[4][3])
        assertNull(monday[4][4])
        // February 2026 begins on a Sunday: four whole weeks when weeks start on Sunday, five from Monday.
        assertEquals(4, YearLayout.weeks(YearMonth.of(2026, 2), WeekStart.Sunday).size)
        assertEquals(5, YearLayout.weeks(YearMonth.of(2026, 2), WeekStart.Monday).size)
        assertEquals(LocalDate.of(2026, 12, 1), YearLayout.weeks(december, WeekStart.Saturday)[0][3])
    }

    private fun bar(id: String, from: String, to: String, lane: Int, trip: Boolean = false) = YearPlan.Bar(id, id, from, to, trip, lane)

    @Test
    fun aBarIsCutIntoItsWeeksAndOnlyTwoLanesAreDrawn() {
        val weeks = YearLayout.weeks(december, WeekStart.Monday)
        val bars = listOf(bar("trip", "2026-12-12", "2026-12-16", 0, true), bar("b", "2026-12-14", "2026-12-14", 1), bar("c", "2026-12-14", "2026-12-15", 2), bar("d", "2026-12-15", "2026-12-15", 3))
        val first = YearLayout.bars(weeks[1], bars)
        assertEquals(listOf(5 to 6), first.segments.map { it.from to it.to })
        assertEquals(0, first.hidden)
        val second = YearLayout.bars(weeks[2], bars)
        assertEquals(listOf("trip" to (0 to 2), "b" to (0 to 0)), second.segments.map { it.bar.itemId to (it.from to it.to) })
        assertEquals(2, second.hidden)
        assertEquals(2, second.lanes)
        assertEquals(0, YearLayout.bars(weeks[4], bars).lanes)
    }

    @Test
    fun marksAreThreeShortLinesThenACount() {
        fun mark(day: Int, urgent: Boolean = false) = YearPlan.Mark("m$day", "Birthday $day", "2026-12-%02d".format(day), urgent)
        val marks = listOf(mark(20), mark(3, true), mark(12), mark(25), YearPlan.Mark("x", "Other month", "2026-11-30", false))
        val closed = YearLayout.marks(marks, december, false)
        assertEquals(listOf("3 Birthday 3", "12 Birthday 12", "20 Birthday 20"), closed.lines.map { it.text })
        assertEquals(true, closed.lines[0].isUrgent)
        assertEquals(1, closed.more)
        val open = YearLayout.marks(marks, december, true)
        assertEquals(4, open.lines.size)
        assertEquals(0, open.more)
    }

    @Test
    fun aMonthIsSummedUpInWords() {
        val days = (1..31).associate { LocalDate.of(2026, 12, it) to YearPlan.Day("2026-12-%02d".format(it), if (it in 10..11) 2 else 0, if (it == 25) "Christmas" else null) }
        val trip = bar("t", "2026-12-28", "2027-01-03", 0, true)
        assertEquals("2 days with plans, 1 holiday, 1 trip", YearLayout.summary(december, days, listOf(trip)))
        assertEquals("nothing planned", YearLayout.summary(YearMonth.of(2026, 5), days, emptyList()))
    }

    @Test
    fun wideScreensShowFourMonthsAcross() {
        assertEquals(2, YearLayout.across(411))
        assertEquals(4, YearLayout.across(840))
    }
}
