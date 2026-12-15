package app.hoshizora.tokizora.core

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAccessor
import java.time.temporal.TemporalAdjusters
import java.util.Locale

// Between java.time and the engine's text formats (`2026-12-12`, `2026-12-12T09:00:00`,
// `2026-12-12T17:00:00Z`).

private val wireLocal = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT)

fun LocalDateTime.wire(): String = format(wireLocal)
fun String.toInstant(): Instant = Instant.parse(this)
fun Instant.local(zone: ZoneId): LocalDateTime = LocalDateTime.ofInstant(this, zone)

val LocalDateTime.minuteOfDay: Int get() = hour * 60 + minute

/** First day of this day's week. The month grid itself comes from the engine (`Engine.month`). */
fun LocalDate.weekStart(first: WeekStart): LocalDate = with(TemporalAdjusters.previousOrSame(first.day))

/** `14:30`, or `2:30 PM` with an ordinary space. */
fun LocalDateTime.clock(hour12: Boolean): String = text(if (hour12) "h:mm a" else "HH:mm")

/** A time of day by its minute. The end of a day, 24:00, is midnight in the 12-hour clock. */
fun clockOfMinute(minute: Int, hour12: Boolean): String =
    if (hour12) "${twelve(minute / 60)}:${two(minute % 60)} ${meridiem(minute / 60)}" else "${two(minute / 60)}:${two(minute % 60)}"

/** The short form of a whole hour, for gutters: `2 PM`, or `14:00`. */
fun hourLabel(hour: Int, hour12: Boolean): String = if (hour12) "${twelve(hour)} ${meridiem(hour)}" else "${two(hour)}:00"

private fun two(n: Int) = String.format(Locale.ROOT, "%02d", n)
private fun twelve(hour: Int) = (hour % 12).let { if (it == 0) 12 else it }
private fun meridiem(hour: Int) = if (hour % 24 < 12) "AM" else "PM"

private val formatters = java.util.concurrent.ConcurrentHashMap<String, DateTimeFormatter>()

/** Text for people, e.g. `"EEEE, MMMM d"`. The interface is English, so dates are too. */
fun TemporalAccessor.text(pattern: String): String =
    formatters.getOrPut(pattern) { DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH) }.format(this)

fun durationText(minutes: Int): String {
    val (h, m) = minutes / 60 to minutes % 60
    return if (h == 0) "${m}m" else if (m == 0) "${h}h" else "${h}h ${m}m"
}

val ZoneId.city: String get() = id.substringAfterLast('/').replace('_', ' ')

// Reading items

/** The title to show anywhere but in the form's title field: "25th Birthday", "Check in · Hotel". */
val CalendarItem.shownTitle: String get() = (displayTitle ?: title).ifEmpty { "Untitled" }

/** [shownTitle] with a " ?" for something tentative; where there is no room for a styled mark. */
val CalendarItem.markedTitle: String get() = if (isTentative) "$shownTitle ?" else shownTitle

fun CalendarItem.firstDay(zone: ZoneId): LocalDate? = when (val time = timeMode) {
    is TimeMode.FixedUtc -> time.startUtc.toInstant().local(zone).toLocalDate()
    is TimeMode.FloatingLocal -> LocalDateTime.parse(time.startLocal).toLocalDate()
    is TimeMode.AllDay -> LocalDate.parse(time.startDate)
    TimeMode.Unscheduled -> null
}

/** "Thu, Dec 17 · 14:00–15:00" in the zone on screen. */
fun CalendarItem.whenText(zone: ZoneId, hour12: Boolean): String {
    val day = "EEE, MMM d"
    fun span(a: LocalDateTime, b: LocalDateTime): String {
        val endDay = if (a.toLocalDate() == b.toLocalDate()) "" else b.text(day) + " "
        return "${a.text(day)} · ${a.clock(hour12)}–$endDay${b.clock(hour12)}"
    }
    return when (val time = timeMode) {
        is TimeMode.FixedUtc -> span(time.startUtc.toInstant().local(zone), time.endUtc.toInstant().local(zone))
        is TimeMode.FloatingLocal -> span(LocalDateTime.parse(time.startLocal), LocalDateTime.parse(time.endLocal)) + " local time"
        is TimeMode.AllDay -> LocalDate.parse(time.startDate).text(day) +
            if (time.startDate == time.endDate) ", all day" else " – " + LocalDate.parse(time.endDate).text(day)
        TimeMode.Unscheduled -> when (bucket?.span) {
            BucketSpan.Week -> "This week"
            BucketSpan.Month -> "This month"
            null -> "No date yet"
        }
    }
}

val Buffers.summary: String?
    get() = listOf(prepMin to "prep", travelMin to "travel", recoveryMin to "recovery")
        .filter { it.first > 0 }.joinToString(", ") { "${it.first}m ${it.second}" }.ifEmpty { null }
