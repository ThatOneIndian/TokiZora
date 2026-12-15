package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.text
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters

/** The week or month Insights looks at, whole, from first day to last (both inclusive). */
object InsightsRange {
    class Range(val start: LocalDate, val end: LocalDate)

    fun of(isWeek: Boolean, around: LocalDate, weekStart: WeekStart): Range =
        if (isWeek) around.with(TemporalAdjusters.previousOrSame(weekStart.day)).let { Range(it, it.plusDays(6)) }
        else Range(around.withDayOfMonth(1), around.with(TemporalAdjusters.lastDayOfMonth()))

    /** Whole weeks or months away from `range`. */
    fun moved(isWeek: Boolean, range: Range, steps: Long, weekStart: WeekStart): Range =
        of(isWeek, if (isWeek) range.start.plusWeeks(steps) else range.start.plusMonths(steps), weekStart)

    /** Nothing lies ahead of the range that holds today. */
    fun isCurrentOrLater(range: Range, today: LocalDate) = range.end >= today

    fun title(isWeek: Boolean, range: Range): String = when {
        !isWeek -> range.start.text("MMMM yyyy")
        range.start.month == range.end.month -> "${range.start.text("MMM d")} – ${range.end.text("d")}"
        else -> "${range.start.text("MMM d")} – ${range.end.text("MMM d")}"
    }

    /** What a screen reader hears for one day's bar. */
    fun spoken(date: LocalDate, label: String) = "${date.text("EEEE, MMMM d")}, ${label.ifBlank { "nothing planned" }}"
}
