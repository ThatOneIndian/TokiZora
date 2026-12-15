package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.ProjectedDay
import java.time.LocalDate

/** One row of the agenda: a day with something in it (and today, always), or a run of empty days in one line. */
sealed interface FeedRow {
    val from: LocalDate
    val to: LocalDate

    class Day(val day: ProjectedDay) : FeedRow {
        override val from: LocalDate = LocalDate.parse(day.date)
        override val to get() = from
    }

    class Quiet(override val from: LocalDate, override val to: LocalDate) : FeedRow
}

/** A note counts: a day with only a note shows in the agenda. */
val ProjectedDay.isEmpty: Boolean get() = contextRibbons.isEmpty() && allDayItems.isEmpty() && timedItems.isEmpty() && dayNotes.isEmpty()

/**
 * The days the agenda has loaded: one run of whole days, grown a chunk at a time in either direction.
 * A direction stops growing once it has held nothing for two years.
 */
class DayFeed(val days: List<ProjectedDay>, val hasBefore: Boolean = true, val hasAfter: Boolean = true) {
    val first: LocalDate get() = LocalDate.parse(days.first().date)
    val last: LocalDate get() = LocalDate.parse(days.last().date)

    /** How many days to ask for next after the last loaded: a chunk, or twice the nothing so far, so an empty calendar settles fast. */
    val nextAfter: ClosedRange<LocalDate> get() = last.plusDays(1)..last.plusDays(step(emptyAfter()))

    /** The same, before the first loaded day. */
    val nextBefore: ClosedRange<LocalDate> get() = first.minusDays(step(emptyBefore()))..first.minusDays(1)

    /** The days asked for in [nextAfter], in order. */
    fun after(more: List<ProjectedDay>): DayFeed = (days + more).let { DayFeed(it, hasBefore, hasAfter = more.isNotEmpty() && !it.isQuietAfter()) }

    /** The days asked for in [nextBefore], in order. */
    fun before(more: List<ProjectedDay>): DayFeed = (more + days).let { DayFeed(it, hasBefore = more.isNotEmpty() && !it.isQuietBefore(), hasAfter) }

    /** What the days are now (after an edit), over the same dates. */
    fun reloaded(fresh: List<ProjectedDay>) = DayFeed(fresh, hasBefore, hasAfter)

    fun rows(today: LocalDate): List<FeedRow> = buildList {
        var from: LocalDate? = null
        var to: LocalDate? = null
        for (day in days) {
            val date = LocalDate.parse(day.date)
            if (day.isEmpty && date != today) {
                from = from ?: date
                to = date
            } else {
                from?.let { add(FeedRow.Quiet(it, to!!)) }
                from = null
                add(FeedRow.Day(day))
            }
        }
        from?.let { add(FeedRow.Quiet(it, to!!)) }
    }

    private fun step(empty: Int) = maxOf(CHUNK, minOf(empty, GIVE_UP - empty)).toLong()

    private fun emptyAfter() = days.takeLastWhile { it.isEmpty }.size
    private fun emptyBefore() = days.takeWhile { it.isEmpty }.size
    private fun List<ProjectedDay>.isQuietAfter() = takeLastWhile { it.isEmpty }.size >= GIVE_UP
    private fun List<ProjectedDay>.isQuietBefore() = takeWhile { it.isEmpty }.size >= GIVE_UP

    companion object {
        /** Four weeks. */
        const val CHUNK = 28
        const val GIVE_UP = 730

        /** Where the agenda opens: two weeks of the past above today, four weeks ahead. */
        fun opening(today: LocalDate): ClosedRange<LocalDate> = today.minusDays(14)..today.plusDays(CHUNK - 1L)
    }
}
