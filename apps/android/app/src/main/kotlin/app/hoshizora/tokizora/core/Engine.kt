package app.hoshizora.tokizora.core

import java.time.LocalDate
import java.time.YearMonth
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import uniffi.tokizora_uniffi.FfiException
import uniffi.tokizora_uniffi.TokizoraFfiEngine

/** `kind` is the shared `CoreError` name, e.g. `itemNotFound`. */
class EngineException(val kind: String, val detail: String) : Exception("$kind: $detail")

/**
 * Typed front for `TokizoraFfiEngine`: one JSON request in, one JSON result out
 * (`EngineRequest` in crates/tokizora-core/src/api.rs).
 */
class Engine private constructor(private val ffi: TokizoraFfiEngine) {
    constructor() : this(TokizoraFfiEngine())

    data class QuietConfig(val collapsed: Boolean, val pxPerHour: Double, val seamPx: Double)

    // Reads

    fun items(): List<CalendarItem> = call("listItems")
    fun unscheduled(): List<CalendarItem> = call("listUnscheduled")
    fun item(id: String): CalendarItem? = call("getItem") { put("itemId", id) }

    fun day(date: LocalDate, zone: ZoneId, quiet: QuietConfig): ProjectedDay = call("projectDay") {
        put("date", date.toString())
        put("viewTz", zone.id)
        putJsonObject("quietHours") {
            put("collapsed", quiet.collapsed)
            put("pxPerHour", quiet.pxPerHour)
            put("seamPx", quiet.seamPx)
        }
    }

    /** With `quiet`, every day carries the same folded hours and card positions as [day] gives. */
    fun range(start: LocalDate, end: LocalDate, zone: ZoneId, quiet: QuietConfig? = null): ProjectedRange = call("projectRange") {
        put("startDate", start.toString())
        put("endDate", end.toString())
        put("viewTz", zone.id)
        if (quiet != null) putJsonObject("quietHours") {
            put("collapsed", quiet.collapsed)
            put("pxPerHour", quiet.pxPerHour)
            put("seamPx", quiet.seamPx)
        }
    }

    /** The whole weeks that show a month, from the first day of the week (the user's, else the phone's). */
    fun month(month: YearMonth, zone: ZoneId): ProjectedRange = call("projectMonth") {
        put("month", month.toString())
        put("viewTz", zone.id)
    }

    fun preferences(): EnginePreferences = call("getPreferences")

    /** The holiday calendars there are, each on or off. */
    fun holidayCalendars(): List<HolidayCalendar> = call("listHolidayCalendars")

    /** Alerts for events that have not started, soonest first. */
    fun alerts(zone: ZoneId, leadMin: Int, days: Int): List<EventAlert> = call("upcomingAlerts") {
        put("viewTz", zone.id)
        put("leadMin", leadMin)
        put("days", days)
    }

    fun parse(input: String, now: LocalDateTime, zone: ZoneId): ParsedQuickAdd = call("parseQuickAdd") {
        put("viewTz", zone.id)
        put("input", input)
        put("referenceLocal", now.wire())
    }

    /** Open times for a new event, soonest first. */
    fun findTime(options: FindTimeOptions, zone: ZoneId): List<OpenTime> = call("findTime") {
        put("viewTz", zone.id)
        put("options", json.encodeToJsonElement(options))
    }

    /** A trip day by day. */
    fun tripPlan(id: String, zone: ZoneId): TripPlan = call("tripPlan") {
        put("id", id)
        put("viewTz", zone.id)
    }

    /** A fresh copy to change and save as a new item. Changes nothing itself. */
    fun duplicate(item: CalendarItem): CalendarItem = call("duplicateItem") {
        put("item", json.encodeToJsonElement(item))
        put("newId", newId())
    }

    /** The time an item gets when it is dragged. Nothing is stored yet. */
    fun adjusted(time: TimeMode, zone: ZoneId, minutes: Int, lengthDeltaMin: Int, days: Int = 0): TimeMode = call("adjustTime") {
        put("viewTz", zone.id)
        put("timeMode", json.encodeToJsonElement(time))
        put("days", days)
        put("minutes", minutes)
        put("lengthDeltaMin", lengthDeltaMin)
    }

    /** `.ics` text of one item or calendar, or of everything. */
    fun exportIcs(itemId: String?, calendarId: String?, zone: ZoneId): IcsExport = call("exportIcs") {
        put("viewTz", zone.id)
        putJsonObject("options") {
            put("itemId", itemId)
            put("calendarId", calendarId)
        }
    }

    /** The whole calendar as one file. `nowMs` names it and is its `createdMs`. */
    fun exportBackup(zone: ZoneId, nowMs: Long = System.currentTimeMillis()): Backup = call("exportBackup", nowMs) { put("viewTz", zone.id) }

    /** Says what is in a backup file. Changes nothing. */
    fun inspectBackup(text: String, zone: ZoneId): BackupSummary = call("inspectBackup") {
        put("text", text)
        put("viewTz", zone.id)
    }

    /**
     * How the phone writes times and starts weeks, and where it is (what comes back days after it is
     * done counts from today there). Not saved, so every engine needs it again.
     */
    fun setDeviceLocale(locale: DeviceLocale, zone: ZoneId = ZoneId.systemDefault()) {
        raw("setDeviceLocale") {
            put("timeZone", zone.id)
            put("hour12", locale.hour12)
            put("weekStart", json.encodeToJsonElement(locale.weekStart))
        }
    }

    /** Open times as text to send to somebody. */
    fun formatSlots(times: List<OpenTime>, zone: ZoneId, other: String? = null): String = call("formatSlots") {
        put("slots", JsonArray(times.map { buildJsonObject { put("startUtc", it.startUtc); put("endUtc", it.endUtc) } }))
        put("viewTz", zone.id)
        put("otherTz", other)
    }

    /** Days until trips and marked items, soonest first. */
    fun countdowns(zone: ZoneId, limit: Int = 50): List<Countdown> = call("countdowns") {
        put("viewTz", zone.id)
        put("limit", limit)
    }

    fun templates(): List<ItemTemplate> = call("listTemplates")

    /** `item` as a template named after its title, still without an id. */
    fun template(item: CalendarItem): ItemTemplate = call("templateFromItem") { put("item", json.encodeToJsonElement(item)) }

    fun cities(): List<SkyCity> = call("listCities")

    /** Sun and moon of each day in the chosen city (`skyCity`), or in [cityId]. */
    fun sky(start: LocalDate, end: LocalDate, cityId: String? = null): List<SkyDay> = call("sky") {
        put("startDate", start.toString())
        put("endDate", end.toString())
        put("cityId", cityId)
    }

    /** How light it is through a day, every quarter of an hour. */
    fun skyLight(date: LocalDate, zone: ZoneId): List<LightStop> = call("skyLight") {
        put("date", date.toString())
        put("viewTz", zone.id)
    }

    fun taskBuckets(zone: ZoneId): TaskBuckets = call("taskBuckets") { put("viewTz", zone.id) }

    /** The last time, the next one, and what is open. */
    fun searchLog(query: String, zone: ZoneId): LifeLog = call("searchLog") {
        put("query", query)
        put("viewTz", zone.id)
    }

    fun trash(): List<TrashLine> = call("listTrash")

    fun year(year: Int, zone: ZoneId, calendarIds: List<String>? = null): YearPlan = call("projectYear") {
        put("year", year)
        put("viewTz", zone.id)
        if (calendarIds != null) put("calendarIds", json.encodeToJsonElement(calendarIds))
    }

    fun insights(start: LocalDate, end: LocalDate, zone: ZoneId): Insights = call("insights") {
        put("startDate", start.toString())
        put("endDate", end.toString())
        put("viewTz", zone.id)
    }

    fun tripText(id: String, zone: ZoneId, isMarkdown: Boolean = false): TripText = call("tripText") {
        put("id", id)
        put("viewTz", zone.id)
        put("format", if (isMarkdown) "markdown" else "text")
    }

    /** A copy for another day, at `startMin` if given. Changes nothing itself. */
    fun duplicateTo(item: CalendarItem, date: LocalDate, startMin: Int?, zone: ZoneId): CalendarItem = call("duplicateTo") {
        put("item", json.encodeToJsonElement(item))
        put("newId", newId())
        put("date", date.toString())
        put("startMin", startMin)
        put("viewTz", zone.id)
    }

    fun layers(): List<Layer> = call("listLayers")

    /** The colour of each calendar that has one. */
    fun layerColors(): Map<String, String> = buildMap { for (layer in layers()) layer.color?.let { put(layer.id, it) } }

    fun travel(): TravelState = call("getTravelState")

    fun snapshot(): String = raw("exportSnapshot")

    // Changes

    fun create(item: CalendarItem): MutationResult = apply(creating(item))
    fun update(item: CalendarItem): MutationResult = apply(updating(item))

    fun importIcs(text: String): IcsImport = call("importIcs") { put("text", text) }

    /**
     * Replaces everything with a backup; undo is cleared. What was there comes back as
     * `replaced`, to be kept by the caller. On an error nothing changes.
     */
    fun restoreBackup(text: String, zone: ZoneId, nowMs: Long = System.currentTimeMillis()): Restored = call("restoreBackup", nowMs) {
        put("text", text)
        put("viewTz", zone.id)
    }

    fun subscribe(layerId: String, subscription: LayerSubscription): MutationResult = apply(command("setLayerSubscription") {
        put("layerId", layerId)
        put("subscription", json.encodeToJsonElement(subscription))
    })

    /** Adds a calendar or changes its name and colour. Only for calendars that aren't shared: `Layer` keeps just a part of `sharing`. */
    fun saveLayer(layer: Layer): MutationResult = apply(command("upsertLayer") {
        put("layer", json.encodeToJsonElement(layer))
    })

    /** Removes a calendar and everything in it. */
    fun removeLayer(id: String): MutationResult = apply(command("deleteLayer") {
        put("layerId", id)
        put("cascade", true)
    })

    fun delete(id: String): MutationResult = apply(command("deleteItem") {
        put("itemId", id)
    })

    /** Changes one occurrence (`base` as it was shown), it and the following ones, or the whole series. */
    fun editSeries(base: CalendarItem, item: CalendarItem, scope: SeriesScope, zone: ZoneId, travel: TravelChange? = null): MutationResult =
        // The plan goes first: the second half of a split takes it over.
        apply(travel?.command, command("editSeries") {
            put("base", json.encodeToJsonElement(base))
            put("item", json.encodeToJsonElement(item))
            put("scope", json.encodeToJsonElement(scope))
            put("newId", newId())
            put("viewTz", zone.id)
        })

    /** Ends a series just before this occurrence. */
    fun removeFollowing(item: CalendarItem, zone: ZoneId): MutationResult = apply(command("deleteFollowing") {
        put("itemId", item.recurrenceMasterId)
        put("originalStart", item.originalStartUtc)
        put("viewTz", zone.id)
    })

    /** Moves everything still ahead today by `deltaMin`. */
    fun shiftRemaining(now: LocalDateTime, deltaMin: Int, zone: ZoneId): MutationResult = call("bulkShiftRemaining") {
        put("date", now.toLocalDate().toString())
        put("viewTz", zone.id)
        put("afterMinute", now.minuteOfDay)
        put("deltaMin", deltaMin)
    }

    /** Moves what can move by `deltaMin`, up to the next fixed plan. A `preview` changes nothing. */
    fun runLate(from: LocalDateTime, deltaMin: Int, zone: ZoneId, preview: Boolean = false): RunLate = call("runLate") {
        put("date", from.toLocalDate().toString())
        put("viewTz", zone.id)
        put("afterMinute", from.minuteOfDay)
        put("deltaMin", deltaMin)
        put("preview", preview)
    }

    /** Saving under a name that is taken replaces that template. */
    fun saveTemplate(template: ItemTemplate): MutationResult = apply(command("upsertTemplate") { put("template", json.encodeToJsonElement(template)) })
    fun deleteTemplate(id: String): MutationResult = apply(command("deleteTemplate") { put("templateId", id) })

    /** Takes an item off its time and into this week or month; without `span` it only loses its time. */
    fun setBucket(itemId: String, span: BucketSpan?, zone: ZoneId): MutationResult = apply(command("setBucket") {
        put("itemId", itemId)
        if (span != null) put("span", json.encodeToJsonElement(span))
        put("viewTz", zone.id)
    })

    fun saveDayNote(note: DayNote): MutationResult = apply(command("upsertDayNote") { put("note", json.encodeToJsonElement(note)) })
    fun deleteDayNote(id: String): MutationResult = apply(command("deleteDayNote") { put("noteId", id) })

    fun restoreFromTrash(id: String): MutationResult = apply(command("restoreFromTrash") { put("trashId", id) })

    /** Deletes for good, with no undo: what is older than thirty days, or one entry, or everything. Returns how many went. */
    fun purgeTrash(id: String? = null, all: Boolean = false): Int = call("purgeTrash") {
        put("all", all)
        put("trashId", id)
    }

    /**
     * Changes the preferences as one undo step, or does nothing (null) when `edit` changes nothing.
     * Read-modify-write: what this app does not know about stays as the core has it.
     */
    fun editPreferences(edit: (EnginePreferences) -> EnginePreferences): MutationResult? {
        val old = json.parseToJsonElement(raw("getPreferences")).jsonObject
        val before = json.decodeFromJsonElement<EnginePreferences>(old)
        val after = edit(before)
        if (after == before) return null
        val kept = old.filterKeys { it !in EnginePreferences.FIELDS }
        return apply(command("setPreferences") { put("preferences", JsonObject(kept + json.encodeToJsonElement(after).jsonObject)) })
    }

    fun setTravel(settings: TravelSettings): MutationResult = apply(command("setTravelSettings") { put("settings", json.encodeToJsonElement(settings)) })
    fun setTravel(change: TravelChange): MutationResult = apply(change.command)

    /** A new travel plan for an item or series, null to go back to its own travel minutes. */
    data class TravelChange(val itemId: String, val plan: TravelPlan?)

    private val TravelChange.command get() = command("setTravelPlan") {
        put("itemId", itemId)
        if (plan != null) put("plan", json.encodeToJsonElement(plan))
    }

    /** Fills in travel times from built-in demo estimates. Not an undo step. */
    fun refreshDemoTravel(start: LocalDate, end: LocalDate, zone: ZoneId): DemoTravel = call("refreshDemoTravel") {
        put("startDate", start.toString())
        put("endDate", end.toString())
        put("viewTz", zone.id)
    }

    /** Shows events of the phone's own calendars, read-only. The engine never saves them. */
    fun setDevice(content: DeviceContent) {
        raw("setDeviceCalendars") {
            put("calendars", json.encodeToJsonElement(content.calendars))
            put("events", json.encodeToJsonElement(content.events))
        }
    }

    fun undo(): MutationResult? = call("undo")
    fun redo(): MutationResult? = call("redo")

    /**
     * Saves an edit. One occurrence of a series is stored by the core as an exception, leaving the
     * series alone; `zone` is the one the occurrence was shown in.
     */
    fun save(item: CalendarItem, travel: TravelChange? = null, zone: ZoneId = ZoneId.systemDefault()): MutationResult =
        apply(command("saveItem") {
            put("item", json.encodeToJsonElement(item))
            put("viewTz", zone.id)
        }, travel?.command)

    /** Deletes an item. The core cancels one occurrence of a series, or the series would show it again. */
    fun remove(item: CalendarItem, zone: ZoneId = ZoneId.systemDefault()): MutationResult = apply(command("removeItem") {
        put("itemId", item.id)
        if (item.recurrenceMasterId != null) put("occurrence", json.encodeToJsonElement(item))
        put("viewTz", zone.id)
    })

    // Plumbing

    // Account sync (docs/SYNC.md section 11)

    fun cloudStatus(): CloudStatus = call("cloudStatus")
    fun cloudLink(userId: String): CloudStatus = call("cloudLink") { put("userId", userId) }
    fun cloudUnlink() {
        raw("cloudUnlink")
    }
    fun cloudApply(records: JsonArray, cursor: Long, nowMs: Long = System.currentTimeMillis()): CloudApplied = call("cloudApply", nowMs) {
        put("records", records)
        put("cursor", cursor)
    }
    fun cloudPush(nowMs: Long): CloudPush = call("cloudPush", nowMs) {}
    fun cloudPushed(sent: JsonArray, taken: JsonArray) {
        raw("cloudPushed") {
            put("sent", sent)
            put("taken", taken)
        }
    }

    /** Null when the other version stays: nothing to undo. */
    fun cloudResolve(itemId: String, keep: CloudKeep): MutationResult? = call("cloudResolve") {
        put("itemId", itemId)
        put("keep", keep.wire)
        put("newId", newId())
    }

    private fun command(kind: String, fields: JsonObjectBuilder.() -> Unit): JsonObject = buildJsonObject { put("kind", kind); fields() }
    private fun creating(item: CalendarItem) = command("createItem") { put("item", json.encodeToJsonElement(item)) }
    private fun updating(item: CalendarItem) = command("updateItem") { put("item", json.encodeToJsonElement(item)) }

    /** Several commands are one undo step. */
    private fun apply(vararg commands: JsonObject?): MutationResult {
        val all = commands.filterNotNull()
        return call("applyCommand") { put("command", all.singleOrNull() ?: command("batch") { put("commands", JsonArray(all)) }) }
    }

    private fun raw(method: String, nowMs: Long? = null, fields: JsonObjectBuilder.() -> Unit = {}): String = mapped {
        ffi.dispatchJson(buildJsonObject { put("method", method); fields() }.toString(), nowMs)
    }

    private inline fun <reified T> call(method: String, noinline fields: JsonObjectBuilder.() -> Unit = {}): T =
        json.decodeFromString(raw(method, null, fields))

    private inline fun <reified T> call(method: String, nowMs: Long, noinline fields: JsonObjectBuilder.() -> Unit): T =
        json.decodeFromString(raw(method, nowMs, fields))

    companion object {
        private val json = Json {
            encodeDefaults = true
            explicitNulls = false
            ignoreUnknownKeys = true
        }

        fun fromSnapshot(snapshot: String): Engine = mapped { Engine(TokizoraFfiEngine.fromSnapshotJson(snapshot)) }

        fun newId(prefix: String = "item") = "$prefix-${UUID.randomUUID()}"

        private inline fun <T> mapped(body: () -> T): T = try {
            body()
        } catch (e: FfiException.Engine) {
            throw EngineException(e.kind, e.detail)
        }
    }
}
