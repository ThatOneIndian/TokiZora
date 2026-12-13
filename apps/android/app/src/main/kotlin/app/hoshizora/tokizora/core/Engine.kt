package app.hoshizora.tokizora.core

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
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

    fun range(start: LocalDate, end: LocalDate, zone: ZoneId): ProjectedRange = call("projectRange") {
        put("startDate", start.toString())
        put("endDate", end.toString())
        put("viewTz", zone.id)
    }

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

    /** Upcoming first, then undated, then past. */
    fun search(query: String, zone: ZoneId): List<SearchHit> = call("searchItems") {
        put("viewTz", zone.id)
        put("query", query)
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
    fun adjusted(time: TimeMode, zone: ZoneId, minutes: Int, lengthDeltaMin: Int): TimeMode = call("adjustTime") {
        put("viewTz", zone.id)
        put("timeMode", json.encodeToJsonElement(time))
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

    fun layers(): List<Layer> = call("listLayers")

    /** The colour of each calendar that has one. */
    fun layerColors(): Map<String, String> = buildMap { for (layer in layers()) layer.color?.let { put(layer.id, it) } }

    fun snapshot(): String = raw("exportSnapshot")

    // Changes

    fun create(item: CalendarItem): MutationResult = apply("createItem", item)
    fun update(item: CalendarItem): MutationResult = apply("updateItem", item)

    fun importIcs(text: String): IcsImport = call("importIcs") { put("text", text) }

    fun subscribe(layerId: String, subscription: LayerSubscription): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "setLayerSubscription")
            put("layerId", layerId)
            put("subscription", json.encodeToJsonElement(subscription))
        }
    }

    /** Adds a calendar or changes its name and colour. Only for calendars that aren't shared: `Layer` keeps just a part of `sharing`. */
    fun saveLayer(layer: Layer): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "upsertLayer")
            put("layer", json.encodeToJsonElement(layer))
        }
    }

    /** Removes a calendar and everything in it. */
    fun removeLayer(id: String): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "deleteLayer")
            put("layerId", id)
            put("cascade", true)
        }
    }

    fun delete(id: String): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "deleteItem")
            put("itemId", id)
        }
    }

    /** Changes one occurrence (`base` as it was shown), it and the following ones, or the whole series. */
    fun editSeries(base: CalendarItem, item: CalendarItem, scope: SeriesScope, zone: ZoneId): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "editSeries")
            put("base", json.encodeToJsonElement(base))
            put("item", json.encodeToJsonElement(item))
            put("scope", json.encodeToJsonElement(scope))
            put("newId", newId())
            put("viewTz", zone.id)
        }
    }

    /** Ends a series just before this occurrence. */
    fun removeFollowing(item: CalendarItem, zone: ZoneId): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", "deleteFollowing")
            put("itemId", item.recurrenceMasterId)
            put("originalStart", item.originalStartUtc)
            put("viewTz", zone.id)
        }
    }

    /** Moves everything still ahead today by `deltaMin`. */
    fun shiftRemaining(now: LocalDateTime, deltaMin: Int, zone: ZoneId): MutationResult = call("bulkShiftRemaining") {
        put("date", now.toLocalDate().toString())
        put("viewTz", zone.id)
        put("afterMinute", now.minuteOfDay)
        put("deltaMin", deltaMin)
    }

    fun undo(): MutationResult? = call("undo")
    fun redo(): MutationResult? = call("redo")

    /**
     * Saves an edit. One occurrence of a series is stored as an exception, leaving the series alone
     * (same rules as apps/web/src/utils/occurrenceOps.ts).
     */
    fun save(item: CalendarItem): MutationResult {
        if (item(item.id) != null) return update(item)
        if (item.recurrenceMasterId == null) return create(item)
        val existing = storedException(item)
        return if (existing != null) update(item.copy(id = existing.id, rrule = null))
        else create(item.copy(id = newId("override"), rrule = null))
    }

    /** Deletes an item. One occurrence of a series is cancelled, or the series would show it again. */
    fun remove(item: CalendarItem): MutationResult {
        if (item.recurrenceMasterId == null) return delete(item.id)
        val exception = item(item.id) ?: storedException(item)
        return if (exception != null) update(exception.copy(isCancelled = true))
        else create(item.copy(id = newId("cancel"), rrule = null, isCancelled = true))
    }

    private fun storedException(item: CalendarItem): CalendarItem? =
        if (item.originalStartUtc == null) null
        else items().firstOrNull { it.recurrenceMasterId == item.recurrenceMasterId && it.originalStartUtc == item.originalStartUtc }

    // Plumbing

    private fun apply(kind: String, item: CalendarItem): MutationResult = call("applyCommand") {
        putJsonObject("command") {
            put("kind", kind)
            put("item", json.encodeToJsonElement(item))
        }
    }

    private fun raw(method: String, fields: JsonObjectBuilder.() -> Unit = {}): String = mapped {
        ffi.dispatchJson(buildJsonObject { put("method", method); fields() }.toString(), null)
    }

    private inline fun <reified T> call(method: String, noinline fields: JsonObjectBuilder.() -> Unit = {}): T =
        json.decodeFromString(raw(method, fields))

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
