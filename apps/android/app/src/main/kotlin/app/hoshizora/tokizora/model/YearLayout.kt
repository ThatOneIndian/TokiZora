package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.YearPlan
import java.time.LocalDate
import java.time.YearMonth

/** What the Year view works out for itself: weeks of a month, bars cut to weeks, marks under a month. */
object YearLayout {
    /** At most this many lanes of bars under a week; the rest is a count. */
    const val LANES = 2

    /** The month in rows of seven; a day of a neighbouring month is null. */
    fun weeks(month: YearMonth, start: WeekStart): List<List<LocalDate?>> {
        val first = month.atDay(1)
        val lead = (first.dayOfWeek.value - start.day.value + 7) % 7
        val cells = List(lead) { null } + (1..month.lengthOfMonth()).map { month.atDay(it) }
        return cells.chunked(7).map { it + List(7 - it.size) { null } }
    }

    /** A bar cut to one week: columns `from` to `to`, both inclusive. */
    class Segment(val bar: YearPlan.Bar, val from: Int, val to: Int)

    /** The bars of one week that fit in the lanes, and how many more there are. */
    class WeekBars(val segments: List<Segment>, val hidden: Int) {
        val lanes get() = (segments.maxOfOrNull { it.bar.lane } ?: -1) + 1
    }

    fun bars(week: List<LocalDate?>, bars: List<YearPlan.Bar>): WeekBars {
        val shown = mutableListOf<Segment>()
        val hidden = mutableSetOf<String>()
        for (bar in bars) {
            val start = LocalDate.parse(bar.startDate)
            val end = LocalDate.parse(bar.endDate)
            val columns = week.indices.filter { i -> week[i]?.let { it >= start && it <= end } == true }
            if (columns.isEmpty()) continue
            if (bar.lane < LANES) shown += Segment(bar, columns.first(), columns.last()) else hidden += bar.itemId
        }
        return WeekBars(shown, hidden.size)
    }

    /** "12 Birthday": the marks of a month as short lines, three unless opened; `more` is how many are left out. */
    class MarkLine(val text: String, val isUrgent: Boolean, val colorHex: String?)

    class MarkLines(val lines: List<MarkLine>, val more: Int)

    fun marks(marks: List<YearPlan.Mark>, month: YearMonth, isOpen: Boolean): MarkLines {
        val all = marks.filter { YearMonth.from(LocalDate.parse(it.date)) == month }.sortedBy { it.date }
        val shown = if (isOpen) all else all.take(3)
        return MarkLines(shown.map { MarkLine("${LocalDate.parse(it.date).dayOfMonth} ${it.title}", it.isUrgent, it.colorHex) }, all.size - shown.size)
    }

    /** The columns of months: four when wide, else two. */
    fun across(widthDp: Int) = if (widthDp >= 600) 4 else 2

    /** What a screen reader hears for a month drawn as one picture. */
    fun summary(month: YearMonth, days: Map<LocalDate, YearPlan.Day>, bars: List<YearPlan.Bar>): String {
        val inMonth = days.filterKeys { YearMonth.from(it) == month }.values
        val busy = inMonth.count { it.busyLevel > 0 }
        val holidays = inMonth.mapNotNull { it.holiday }
        val trips = bars.filter { it.isTrip && YearMonth.from(LocalDate.parse(it.startDate)) <= month && YearMonth.from(LocalDate.parse(it.endDate)) >= month }
        fun count(n: Int, one: String, many: String) = "$n ${if (n == 1) one else many}"
        return listOfNotNull(
            if (busy == 0) "nothing planned" else count(busy, "day with plans", "days with plans"),
            holidays.takeIf { it.isNotEmpty() }?.let { count(it.size, "holiday", "holidays") },
            trips.takeIf { it.isNotEmpty() }?.let { count(it.size, "trip", "trips") },
        ).joinToString(", ")
    }
}
