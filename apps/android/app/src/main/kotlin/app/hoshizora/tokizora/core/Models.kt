@file:OptIn(ExperimentalSerializationApi::class)

package app.hoshizora.tokizora.core

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator

// Kotlin mirror of the wire types in crates/tokizora-core/src/model.rs. `CalendarItem` carries every
// field: an update replaces the whole item, so a field missing here would be erased by an edit.

@Serializable
enum class ItemKind {
    @SerialName("event") Event,
    @SerialName("task") Task,
    @SerialName("tbdDraft") TbdDraft,
    @SerialName("context") Context,
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface TimeMode {
    @Serializable @SerialName("fixedUtc")
    data class FixedUtc(val startUtc: String, val endUtc: String) : TimeMode

    @Serializable @SerialName("floatingLocal")
    data class FloatingLocal(val startLocal: String, val endLocal: String, val originTz: String? = null) : TimeMode

    @Serializable @SerialName("allDay")
    data class AllDay(val startDate: String, val endDate: String) : TimeMode

    @Serializable @SerialName("unscheduled")
    data object Unscheduled : TimeMode
}

@Serializable
data class Buffers(val prepMin: Int = 0, val travelMin: Int = 0, val recoveryMin: Int = 0)

@Serializable
data class ChecklistItem(val id: String, val label: String, val done: Boolean = false)

@Serializable
data class ImportSource(val uid: String, val recurrenceId: String? = null, val calendarName: String, val importId: String)

@Serializable
data class CalendarItem(
    val id: String,
    val kind: ItemKind = ItemKind.Event,
    val title: String = "",
    val timeMode: TimeMode = TimeMode.Unscheduled,
    val calendarId: String = "local",
    val externalId: String? = null,
    val icalUid: String? = null,
    val notes: String = "",
    val location: String = "",
    val buffers: Buffers = Buffers(),
    val rrule: String? = null,
    val recurrenceMasterId: String? = null,
    val originalStartUtc: String? = null,
    val isCancelled: Boolean = false,
    val isCompleted: Boolean = false,
    val checklist: List<ChecklistItem> = emptyList(),
    val colorHex: String? = null,
    val syncState: String = "localOnly",
    val importSource: ImportSource? = null,
    val originTz: String? = null,
    val recurrenceTzMode: String? = null,
    /** Minutes of notice before prep and travel begin. Null: the app's setting; negative: no alert. */
    val alertLeadMin: Int? = null,
    /** Show the days until it. Null: trips do, the rest does not. */
    val countdown: Boolean? = null,
    /** Pencilled in: holds its time, but may still change. */
    val isTentative: Boolean = false,
    /** May be moved when the day runs late. Null: tasks may, events not. */
    val isFlexible: Boolean? = null,
    /** Rings like an alarm instead of a quiet notice. */
    val isUrgent: Boolean = false,
    /** Something without a date that is meant for a week or a month. */
    val bucket: Bucket? = null,
    /** When it was ticked off; the engine keeps it. */
    val completedAt: String? = null,
    /** Comes back this many days after it is done. Not together with `rrule`. */
    val repeatAfterDays: Int? = null,
    /** The year a yearly item counts from ("25th Birthday"). */
    val startYear: Int? = null,
    /** The trip it was put on. */
    val tripId: String? = null,
    val tripRole: TripRole? = null,
    /** For a journey: where it leaves and where it arrives. */
    val zones: List<String> = emptyList(),
    /** Only handed out, never stored: the title to show instead of [title]. */
    val displayTitle: String? = null,
    /** Only handed out: the same event in other calendars, shown as this one. */
    val copies: List<ItemCopy> = emptyList(),
)

@Serializable
enum class BucketSpan {
    @SerialName("week") Week,
    @SerialName("month") Month,
}

/** `from` is any day in the week or month meant. */
@Serializable
data class Bucket(val span: BucketSpan, val from: String)

@Serializable
enum class TripRole(val label: String) {
    @SerialName("lodging") Stay("Stay"),
    @SerialName("transit") Journey("Journey"),
}

@Serializable
data class ItemCopy(val itemId: String, val calendarId: String, val calendarName: String, val colorHex: String? = null)

@Serializable
data class QuietHours(
    val startMin: Int,
    val endMin: Int,
    val collapsed: Boolean,
    val seamPx: Double,
    val gridStartMin: Int,
    val totalGridPx: Double,
    val hiddenItemCount: Int,
    val label: String,
)

@Serializable
data class LayoutSpan(val topPx: Double, val heightPx: Double, val durationMin: Int)

@Serializable
data class TimedItem(
    val item: CalendarItem,
    val occurrenceId: String,
    val date: String,
    val startLabel: String,
    val endLabel: String,
    val isFloating: Boolean,
    val isRecurring: Boolean,
    val startMin: Int,
    val endMin: Int,
    val columnIndex: Int,
    val columnCount: Int,
    val coreSpan: LayoutSpan,
    val prepWing: LayoutSpan? = null,
    val travelWing: LayoutSpan? = null,
    /** Set when the travel time is worked out automatically. */
    val travelAuto: TravelAuto? = null,
    val recoveryWing: LayoutSpan? = null,
    val hasBufferConflict: Boolean,
    val hasCoreConflict: Boolean,
    val layerColor: String? = null,
    val readOnly: Boolean = false,
    val busyOnly: Boolean = false,
    /** `10:30 PST → 15:20 JST (+1)` for a journey between zones; shown in place of the times. */
    val zoneLabel: String? = null,
)

@Serializable
data class ProjectedDay(
    val date: String,
    val contextRibbons: List<CalendarItem>,
    val allDayItems: List<CalendarItem>,
    val timedItems: List<TimedItem>,
    val quietHours: QuietHours,
    /** How full the day is, from 0 (open) to 3 (full). */
    val busyLevel: Int = 0,
    val dayNotes: List<DayNote> = emptyList(),
)

/** A short note about a day. Not a plan: it takes no time and no room. */
@Serializable
data class DayNote(val id: String, val date: String, val text: String)

@Serializable
data class ProjectedRange(val days: List<ProjectedDay>)

@Serializable
data class ParsedQuickAdd(
    val draft: CalendarItem,
    val summary: String,
    val tokens: List<ParsedToken> = emptyList(),
    /** What could not be meant as typed ("2/30"), in words for the user. */
    val warnings: List<String> = emptyList(),
) {
    /** "Every Tue, Thu", when the item repeats. */
    val repeatText: String? get() = if (draft.rrule == null) null else tokens.lastOrNull { it.kind == "repeat" }?.label
}

@Serializable
data class ParsedToken(val kind: String, val label: String)

/** A "time to leave" / "starting soon" alert (`Alert` in crates/tokizora-core/src/alerts.rs). */
@Serializable
data class EventAlert(
    val key: String,
    val occurrenceId: String,
    val title: String,
    val leadText: String? = null,
    val location: String,
    val startsAt: String,
    val isFloating: Boolean,
    val fireAtMs: Long,
    val startMs: Long,
    val isUrgent: Boolean = false,
)

@Serializable
data class MutationResult(val undoLabel: String, val affectedIds: List<String>, val canUndo: Boolean, val canRedo: Boolean)

/** Which occurrences of a repeating item a change is for. */
@Serializable
enum class SeriesScope(val label: String) {
    @SerialName("one") One("Only this one"),
    @SerialName("following") Following("This and following"),
    @SerialName("all") All("All of them");

    companion object {
        /**
         * What the edit of one occurrence can apply to. Empty when nothing changed; a single `One` needs
         * no question. Mirrors scopesForEdit in apps/web/src/utils/seriesEdit.ts.
         */
        fun choices(base: CalendarItem, item: CalendarItem): List<SeriesScope> = when {
            base == item -> emptyList()
            // Done or without a date is about this one only.
            item.timeMode == TimeMode.Unscheduled || item.copy(isCompleted = base.isCompleted) == base -> listOf(One)
            base.rrule != item.rrule -> if (item.rrule == null) listOf(Following) else listOf(Following, All)
            else -> entries
        }
    }
}

/** A search result, ready to open: for a repeating item, its next occurrence (or the last one). */
@Serializable
data class SearchHit(val item: CalendarItem, val date: String? = null, val isPast: Boolean, val isRepeating: Boolean)

/** A calendar. Items name it in `calendarId`. */
@Serializable
data class Layer(
    val id: String,
    val name: String,
    val colorHex: String? = null,
    val sharing: Sharing? = null,
    val subscription: LayerSubscription = LayerSubscription(showOnHome = true, muted = false),
) {
    @Serializable
    data class Sharing(val myRole: String)

    val color get() = subscription.colorOverride ?: colorHex
    val isWritable get() = sharing == null || sharing.myRole in setOf("owner", "editor")

    /** Holds everything made on this phone, so it can't be removed. */
    val isMain get() = sharing == null && id in setOf("local", "tokizora-local")
    val displayName get() = if (isMain && name in setOf("", "Local", id)) "Personal" else name
}

@Serializable
data class LayerSubscription(
    val showOnHome: Boolean,
    val colorOverride: String? = null,
    val muted: Boolean,
    /** Notice for items without their own. Null: the app's setting; negative: no alert. */
    val alertLeadMin: Int? = null,
)

// Automatic travel time (crates/tokizora-core/src/travel.rs)

@Serializable
enum class TravelMode(val label: String, val phrase: String) {
    @SerialName("driving") Driving("Driving", "driving"),
    @SerialName("transit") Transit("Public transport", "by public transport"),
    @SerialName("walking") Walking("Walking", "on foot"),
    @SerialName("cycling") Cycling("Cycling", "by bike"),
}

/** Where a trip to an event starts. `Auto`: the event before it that day, or else home. */
@Serializable
@JsonClassDiscriminator("kind")
sealed interface TravelOrigin {
    @Serializable @SerialName("auto") data object Auto : TravelOrigin
    @Serializable @SerialName("home") data object Home : TravelOrigin
    @Serializable @SerialName("work") data object Work : TravelOrigin
    @Serializable @SerialName("custom") data class Custom(val address: String) : TravelOrigin
}

@Serializable
data class TravelEstimate(val minutes: Int, val provider: String, val computedAtMs: Long, val originLabel: String, val inputFingerprint: String)

/** Automatic travel for one event, or for a whole series. */
@Serializable
data class TravelPlan(val mode: TravelMode, val origin: TravelOrigin = TravelOrigin.Auto, val estimate: TravelEstimate? = null)

@Serializable
data class TravelSettings(
    val enabled: Boolean = false,
    val defaultMode: TravelMode = TravelMode.Driving,
    val homeAddress: String? = null,
    val workAddress: String? = null,
)

@Serializable
data class TravelState(val settings: TravelSettings = TravelSettings(), val plans: Map<String, TravelPlan> = emptyMap())

@Serializable
data class TravelAuto(val minutes: Int)

/** `noOrigin`: items that can't be planned until it is known where they start from. */
@Serializable
data class DemoTravel(val noOrigin: List<String>, val updated: Boolean)

/** The id a travel plan is kept under: a series has one plan. */
val CalendarItem.travelKey: String get() = recurrenceMasterId ?: id

/** What the phone's own calendars hold. Every id starts with [PREFIX]. */
data class DeviceContent(val calendars: List<Layer> = emptyList(), val events: List<CalendarItem> = emptyList()) {
    companion object {
        const val PREFIX = "device:"
    }
}

/** From the phone's own calendar: shown here, changed there. */
val CalendarItem.isFromDevice: Boolean get() = id.startsWith(DeviceContent.PREFIX)

/** Every id of a holiday or its calendar starts with this (`HOLIDAY_PREFIX` in the core). */
const val HOLIDAY_PREFIX = "holidays:"

/** A public holiday the core works out by rule: shown, never stored, never changed. */
val CalendarItem.isHoliday: Boolean get() = id.startsWith(HOLIDAY_PREFIX)

/** Belongs to someone else's calendar, the phone's or a holiday one: read-only here. */
val CalendarItem.isOutside: Boolean get() = isFromDevice || isHoliday

@Serializable
data class IcsExport(val fileName: String, val text: String, val count: Int)

/** What a backup holds. Dates are `yyyy-MM-dd` in the zone it was asked for. */
@Serializable
data class BackupSummary(
    val createdMs: Long? = null,
    val eventCount: Int = 0,
    val taskCount: Int = 0,
    val calendarCount: Int = 0,
    val firstDate: String? = null,
    val lastDate: String? = null,
) {
    val isEmpty: Boolean get() = eventCount == 0 && taskCount == 0 && calendarCount == 0
}

/** Everything as one file: `Tokizora 2026-12-13 1830.json`, JSON text. */
@Serializable
data class Backup(val fileName: String, val text: String, val summary: BackupSummary)

/** After a restore: what came in, and what it replaced (null when nothing was there). */
@Serializable
data class Restored(val summary: BackupSummary, val replaced: Backup? = null)

@Serializable
data class IcsImport(val imported: Int, val updated: Int, val failed: Int, val layerName: String, val mutation: MutationResult)

@Serializable
data class FindTimeOptions(
    val durationMin: Int = 60,
    val buffers: Buffers = Buffers(),
    val days: Int = 7,
    /** Minutes of the day the event must fall between, in both zones. */
    val earliestMin: Int = 9 * 60,
    val latestMin: Int = 18 * 60,
    val otherTz: String? = null,
    val weekdaysOnly: Boolean = true,
    val limit: Int = 60,
)

/** A trip day by day. */
@Serializable
data class TripPlan(
    val item: CalendarItem,
    val startDate: String,
    val endDate: String,
    /** `0` on the first day, negative once it has begun. */
    val startsInDays: Int,
    val isOver: Boolean,
    val days: List<Day>,
    val entryCount: Int,
    val openDays: Int,
    /** Put on this trip but before or after its days; their date is in `until`. */
    val outside: List<Entry> = emptyList(),
) {
    @Serializable
    data class Day(
        val date: String,
        val number: Int,
        val isToday: Boolean,
        val entries: List<Entry>,
        /** Where the night is spent, each with its `displayTitle`. */
        val stays: List<CalendarItem> = emptyList(),
    )

    /** `until` is the last day, for something that runs on past this one. */
    @Serializable
    data class Entry(val item: CalendarItem, val startLabel: String? = null, val endLabel: String? = null, val until: String? = null, val zoneLabel: String? = null)

    /** "5 days · starts tomorrow · 1 day still open" */
    val summary: String get() {
        fun count(n: Int) = if (n == 1) "1 day" else "$n days"
        val today = days.firstOrNull { it.isToday }
        // A trip that is not to be counted down to does not say how far away it is.
        val whenText = when {
            isOver -> "over"
            today != null -> "day ${today.number} today"
            item.countsDown -> countdownText(startsInDays)?.let { "starts ${it.replaceFirstChar(Char::lowercase)}" }
            else -> null
        }
        return listOfNotNull(count(days.size), whenText, "${count(openDays)} still open".takeIf { openDays > 0 && !isOver }).joinToString(" · ")
    }
}

/** Covers more than one day and is not an event itself, so it opens as a plan. */
val CalendarItem.isTrip: Boolean get() = kind == ItemKind.Context && (timeMode as? TimeMode.AllDay)?.let { it.startDate < it.endDate } == true

@Serializable
data class OpenTime(
    val date: String,
    val startUtc: String,
    val endUtc: String,
    val startLabel: String,
    val endLabel: String,
    val other: Other? = null,
    /** Something that lasts all day, such as a trip. */
    val dayNote: String? = null,
) {
    @Serializable
    data class Other(val date: String, val startLabel: String, val endLabel: String, val dayOffset: Int)
}
