package app.hoshizora.tokizora.model

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TravelOrigin
import app.hoshizora.tokizora.core.TravelPlan
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.toInstant
import app.hoshizora.tokizora.core.travelKey
import app.hoshizora.tokizora.core.wire
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit

enum class When(val label: String, val explanation: String) {
    Fixed("Fixed", "Happens at one moment. The shown time changes when you change time zone."),
    Floating("Floating", "Stays at this clock time wherever you are. Good for travel plans."),
    AllDay("All day", "Covers whole days, in every time zone."),
    Unscheduled("No date", "Waits in To do until you pick a time."),
}

enum class Repeat(val rule: String?, val label: String) {
    Never(null, "Never"),
    Daily("FREQ=DAILY", "Every day"),
    Weekdays("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday"),
    Weekly("FREQ=WEEKLY", "Every week"),
    Monthly("FREQ=MONTHLY", "Every month"),
    Yearly("FREQ=YEARLY", "Every year"),
}

/** Editable form of a `CalendarItem`. `start` and `end` are the clock times on screen. */
data class ItemDraft(
    val item: CalendarItem,
    val isNew: Boolean,
    val viewZone: ZoneId,
    val mode: When,
    val start: LocalDateTime,
    val end: LocalDateTime,
    /** As it was when the form opened. */
    val original: CalendarItem = item,
    /** Automatic travel time, null while the item has its own minutes. */
    val travel: TravelPlan? = null,
    private val originalTravel: TravelPlan? = travel,
    /** What is typed in the number fields; kept as text so that a half-typed number is not lost. */
    val afterDaysText: String = item.repeatAfterDays?.toString().orEmpty(),
    val startYearText: String = item.startYear?.toString().orEmpty(),
) {
    val isOccurrence get() = item.recurrenceMasterId != null

    val isTravelAsOpened get() = travel == originalTravel

    /** Comes back some days after it is done: tasks, with or without a date. */
    val canRepeatAfter get() = item.kind == ItemKind.Task || item.kind == ItemKind.TbdDraft || item.repeatAfterDays != null

    val repeatsAfterDone get() = item.repeatAfterDays != null

    val isYearly get() = item.rrule?.split(';')?.contains("FREQ=YEARLY") == true

    /** "Days after it is done" on; stored by [build] from the text. */
    fun repeatAfter(isOn: Boolean): ItemDraft =
        if (isOn) copy(item = item.copy(rrule = null, repeatAfterDays = item.repeatAfterDays ?: DEFAULT_AFTER_DAYS), afterDaysText = afterDaysText.ifBlank { DEFAULT_AFTER_DAYS.toString() })
        else copy(item = item.copy(repeatAfterDays = null))

    /** Nothing to count down to when there is no date, or it comes every day. */
    val canCountDown get() = mode != When.Unscheduled && !isEveryDay(item.rrule)

    /** What to change about travel when saving, if anything. */
    val travelChange: Engine.TravelChange? get() {
        // Not asked for items without a clock time.
        val origin = travel?.origin
        val address = (origin as? TravelOrigin.Custom)?.address?.trim()
        val plan = if (mode == When.AllDay || mode == When.Unscheduled) originalTravel
        else travel?.copy(origin = when {
            origin == null || address?.isEmpty() == true -> TravelOrigin.Auto
            address != null -> TravelOrigin.Custom(address)
            else -> origin
        })
        if (plan == originalTravel) return null
        val isSameTrip = plan?.mode == originalTravel?.mode && plan?.origin == originalTravel?.origin
        return Engine.TravelChange(item.travelKey, if (isSameTrip) plan else plan?.copy(estimate = null))
    }

    /** Moving the start keeps the length. */
    fun withStart(next: LocalDateTime) = copy(start = next, end = end + Duration.between(start, next))

    fun withMode(next: When): ItemDraft = when {
        next == mode -> this
        mode == When.AllDay && next != When.Unscheduled -> {
            val from = start.toLocalDate().atTime(9, 0)
            copy(mode = next, start = from, end = from.plusHours(1))
        }
        else -> copy(mode = next)
    }

    /** Item ready to save. */
    fun build(): CalendarItem {
        val time = when (mode) {
            When.Fixed -> {
                // An untouched time keeps its instant: 01:30 happens twice when clocks go back.
                val old = item.timeMode as? TimeMode.FixedUtc
                TimeMode.FixedUtc(instant(start, old?.startUtc), instant(end, old?.endUtc))
            }
            When.Floating -> {
                val old = item.timeMode as? TimeMode.FloatingLocal
                TimeMode.FloatingLocal(start.wire(), end.wire(), if (old != null) old.originTz else viewZone.id)
            }
            When.AllDay -> TimeMode.AllDay(start.toLocalDate().toString(), end.toLocalDate().toString())
            When.Unscheduled -> TimeMode.Unscheduled
        }
        val rrule = item.rrule.takeIf { mode != When.Unscheduled }
        return item.copy(
            // A week or month is for something without a date.
            bucket = item.bucket.takeIf { mode == When.Unscheduled },
            repeatAfterDays = item.repeatAfterDays?.let { afterDaysText.toIntOrNull()?.takeIf { days -> days in AFTER_DAYS } ?: it },
            // The year only counts for something that comes back every year.
            startYear = startYearText.toIntOrNull()?.takeIf { rrule?.contains("FREQ=YEARLY") == true && it in startYears },
            title = item.title.trim(),
            location = item.location.trim(),
            timeMode = time,
            rrule = rrule,
            // A repeating series stays anchored to the zone it was made in; older ones without one keep their times.
            originTz = item.originTz ?: viewZone.id.takeIf { mode == When.Fixed && rrule != null && (isNew || original.rrule == null) },
            // A draft that has a time is no longer "to be decided".
            kind = if (item.kind == ItemKind.TbdDraft && mode != When.Unscheduled) ItemKind.Event else item.kind,
        )
    }

    private fun instant(clock: LocalDateTime, old: String?): String =
        if (old != null && old.toInstant().local(viewZone) == clock) old
        else clock.atZone(viewZone).toInstant().truncatedTo(ChronoUnit.SECONDS).toString()

    val problem: String?
        get() = when {
            item.title.isBlank() -> "Add a title to save."
            repeatsAfterDone && afterDaysText.toIntOrNull() !in AFTER_DAYS -> "Days must be from ${AFTER_DAYS.first} to ${AFTER_DAYS.last}."
            isYearly && startYearText.isNotEmpty() && startYearText.toIntOrNull() !in startYears -> "Counts from needs a year from ${startYears.first} to ${startYears.last}."
            mode == When.AllDay && end.toLocalDate() < start.toLocalDate() -> END_FIRST
            mode == When.Floating && end < start -> END_FIRST
            mode == When.Fixed && (build().timeMode as TimeMode.FixedUtc).let { it.endUtc.toInstant() < it.startUtc.toInstant() } -> END_FIRST
            else -> null
        }

    /** From 1800 to this year, in the zone of the form. */
    private val startYears get() = FIRST_START_YEAR..LocalDate.now(viewZone).year

    companion object {
        val AFTER_DAYS = 1..365
        const val DEFAULT_AFTER_DAYS = 7
        private const val FIRST_START_YEAR = 1800
        private const val END_FIRST = "The end is before the start."

        /** `FREQ=DAILY` with no gaps or other limits. */
        fun isEveryDay(rule: String?): Boolean {
            val parts = rule?.split(';').orEmpty()
            return "FREQ=DAILY" in parts && parts.all { it == "FREQ=DAILY" || it == "INTERVAL=1" }
        }

        fun of(item: CalendarItem, isNew: Boolean, zone: ZoneId, now: Instant = Instant.now(), travel: TravelPlan? = null): ItemDraft {
            fun draft(mode: When, start: LocalDateTime, end: LocalDateTime) = ItemDraft(item, isNew, zone, mode, start, end, travel = travel)
            return when (val time = item.timeMode) {
                is TimeMode.FixedUtc -> draft(When.Fixed, time.startUtc.toInstant().local(zone), time.endUtc.toInstant().local(zone))
                is TimeMode.FloatingLocal -> draft(When.Floating, LocalDateTime.parse(time.startLocal), LocalDateTime.parse(time.endLocal))
                is TimeMode.AllDay -> draft(When.AllDay, LocalDate.parse(time.startDate).atStartOfDay(), LocalDate.parse(time.endDate).atStartOfDay())
                TimeMode.Unscheduled -> {
                    val next = now.local(zone).truncatedTo(ChronoUnit.HOURS).plusHours(1)
                    draft(When.Unscheduled, next, next.plusHours(1))
                }
            }
        }
    }
}
