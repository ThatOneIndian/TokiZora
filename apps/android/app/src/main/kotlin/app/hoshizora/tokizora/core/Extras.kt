package app.hoshizora.tokizora.core

import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Wire types that are not part of an item: templates, countdowns, the sky, running late, the year and
// the trash. Same names as in crates/tokizora-wasm/src/lib.rs.

/** What comes back each time with the same kind of plan; `/name` in Quick Add applies it. */
@Serializable
data class ItemTemplate(
    val id: String,
    val name: String,
    val title: String,
    val kind: ItemKind,
    val calendarId: String = "local",
    val time: Time = Time.Fixed,
    val durationMin: Int? = null,
    val buffers: Buffers = Buffers(),
    val alertLeadMin: Int? = null,
    val isUrgent: Boolean = false,
    val checklist: List<String> = emptyList(),
    val location: String = "",
    val notes: String = "",
    val colorHex: String? = null,
) {
    @Serializable
    enum class Time {
        @SerialName("fixed") Fixed,
        @SerialName("floating") Floating,
        @SerialName("allDay") AllDay,
        @SerialName("unscheduled") Unscheduled,
    }
}

/** `label`: `Today`, `Tomorrow` or `12 days`. A repeating item comes as its next occurrence. */
@Serializable
data class Countdown(val item: CalendarItem, val date: String, val days: Int, val label: String)

/** The days until something, in words: `Today`, `Tomorrow`, `in 12 days`. Null once it has begun. */
fun countdownText(days: Int): String? = when {
    days < 0 -> null
    days == 0 -> "Today"
    days == 1 -> "Tomorrow"
    else -> "in $days days"
}

/** Trips count down unless told not to, other things only when asked (the core's rule). */
val CalendarItem.countsDown: Boolean get() = countdown ?: (kind == ItemKind.Context)

/** Whole days from [today] to the first day of an item, null when it has no date. */
fun CalendarItem.daysUntil(today: LocalDate, zone: ZoneId): Int? = firstDay(zone)?.let { ChronoUnit.DAYS.between(today, it).toInt() }

/** What a trip's banner says after its title: only while the trip is still ahead. */
fun CalendarItem.awayText(today: LocalDate, zone: ZoneId): String? =
    if (countsDown) daysUntil(today, zone)?.takeIf { it > 0 }?.let(::countdownText) else null

/** Switches the countdown; what it would be anyway is stored as "not chosen". */
fun CalendarItem.withCountdown(isOn: Boolean): CalendarItem = copy(countdown = isOn.takeIf { it != (kind == ItemKind.Context) })

/** Whether Running late may move it: tasks may, events not, unless chosen. */
val CalendarItem.isMovable: Boolean get() = isFlexible ?: (kind == ItemKind.Task)

/** Switches it; what it would be anyway is stored as "not chosen". */
fun CalendarItem.withMovable(isOn: Boolean): CalendarItem = copy(isFlexible = isOn.takeIf { it != (kind == ItemKind.Task) })

@Serializable
data class SkyCity(val id: String, val name: String, val country: String, val tz: String, val lat: Double, val lon: Double)

/** Sun and moon of one day; `polar` says so when the sun does not rise or set. */
@Serializable
data class SkyDay(
    val date: String,
    val moon: Moon,
    val sunriseUtc: String? = null,
    val sunsetUtc: String? = null,
    val sunriseLabel: String? = null,
    val sunsetLabel: String? = null,
    val polar: String? = null,
    val bands: List<LightBand> = emptyList(),
)

/** `lit` is the lit share of the disc, 0 to 1. */
@Serializable
data class Moon(val phase: MoonPhase, val name: String, val lit: Double, val isWaxing: Boolean)

@Serializable
enum class MoonPhase {
    @SerialName("new") New,
    @SerialName("waxingCrescent") WaxingCrescent,
    @SerialName("firstQuarter") FirstQuarter,
    @SerialName("waxingGibbous") WaxingGibbous,
    @SerialName("full") Full,
    @SerialName("waningGibbous") WaningGibbous,
    @SerialName("lastQuarter") LastQuarter,
    @SerialName("waningCrescent") WaningCrescent;

    /** New, full and the two quarters. */
    val isPrincipal get() = this == New || this == FirstQuarter || this == Full || this == LastQuarter
}

@Serializable
data class LightBand(
    val kind: Kind,
    val name: String,
    val isMorning: Boolean,
    val startUtc: String,
    val endUtc: String,
    val startLabel: String,
    val endLabel: String,
) {
    @Serializable
    enum class Kind {
        @SerialName("astronomical") Astronomical,
        @SerialName("blue") Blue,
        @SerialName("golden") Golden,
    }
}

/** How light it is at a minute of the day: 0 at night, 1 in full day. */
@Serializable
data class LightStop(val min: Int, val light: Double)

/** What moved when the day ran late. `result` is missing for a preview or when nothing moved. */
@Serializable
data class RunLate(
    val moved: List<Moved>,
    val stoppedBy: StoppedBy? = null,
    val left: Int,
    val summary: String,
    val result: MutationResult? = null,
) {
    @Serializable
    data class Moved(val itemId: String, val title: String, val fromLabel: String, val toLabel: String)

    @Serializable
    data class StoppedBy(val itemId: String, val title: String, val startLabel: String)
}

@Serializable
data class TaskBuckets(
    val thisWeek: List<CalendarItem> = emptyList(),
    val thisMonth: List<CalendarItem> = emptyList(),
    val later: List<CalendarItem> = emptyList(),
    val someday: List<CalendarItem> = emptyList(),
)

/** An item or a day note. `whenText`: `4 months ago`; `dateLabel`: `Aug 12`. */
@Serializable
data class LogHit(
    val item: CalendarItem? = null,
    val note: DayNote? = null,
    val title: String,
    val date: String? = null,
    @SerialName("when") val whenText: String,
    val dateLabel: String,
    val isRepeating: Boolean,
)

/** Nearest to today first in each list. */
@Serializable
data class LifeLog(val last: List<LogHit> = emptyList(), val upcoming: List<LogHit> = emptyList(), val open: List<LogHit> = emptyList())

@Serializable
data class TrashLine(
    val id: String,
    val kind: Kind,
    val title: String,
    val deletedMs: Long,
    val daysLeft: Int,
    val count: Int,
    val item: CalendarItem? = null,
    val note: DayNote? = null,
) {
    @Serializable
    enum class Kind {
        @SerialName("item") Item,
        @SerialName("series") Series,
        @SerialName("occurrence") Occurrence,
        @SerialName("following") Following,
        @SerialName("calendar") Calendar,
        @SerialName("dayNote") DayNote,
    }
}

/** `laneCount` lanes of bars that never touch within one lane. */
@Serializable
data class YearPlan(val year: Int, val days: List<Day>, val bars: List<Bar>, val laneCount: Int, val marks: List<Mark>) {
    @Serializable
    data class Day(val date: String, val busyLevel: Int, val holiday: String? = null, val hasNote: Boolean = false)

    @Serializable
    data class Bar(
        val itemId: String,
        val title: String,
        val startDate: String,
        val endDate: String,
        val isTrip: Boolean,
        val lane: Int,
        val colorHex: String? = null,
    )

    @Serializable
    data class Mark(val itemId: String, val title: String, val date: String, val isUrgent: Boolean, val colorHex: String? = null)
}

@Serializable
data class Insights(
    val startDate: String,
    val endDate: String,
    val totalMin: Int,
    val totalLabel: String,
    val previousMin: Int,
    /** Empty when there was nothing to compare with. */
    val changeLabel: String,
    val travelMin: Int,
    val travelLabel: String,
    val tasksDone: Int,
    val days: List<Day>,
    val calendars: List<Calendar>,
) {
    @Serializable
    data class Day(val date: String, val minutes: Int, val label: String)

    /** `share` of all calendars' time, 0 to 1. */
    @Serializable
    data class Calendar(
        val calendarId: String,
        val name: String,
        val colorHex: String? = null,
        val minutes: Int,
        val label: String,
        val previousMin: Int,
        val share: Double,
    )
}

/** A trip to send to somebody, or to keep as a file. */
@Serializable
data class TripText(val fileName: String, val text: String)
