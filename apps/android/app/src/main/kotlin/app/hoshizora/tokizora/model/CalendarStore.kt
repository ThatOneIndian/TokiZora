package app.hoshizora.tokizora.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EngineException
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.IcsExport
import app.hoshizora.tokizora.core.IcsImport
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.MutationResult
import app.hoshizora.tokizora.core.OpenTime
import app.hoshizora.tokizora.core.ParsedQuickAdd
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.ProjectedRange
import app.hoshizora.tokizora.core.SearchHit
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TimedItem
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.local
import java.io.IOException
import java.time.Instant
import java.time.LocalDate

/** App state: the engine, what is on screen, and saving. All engine calls from screens go through here. */
class CalendarStore(val settings: AppSettings, private val file: SnapshotFile, private val onSaved: () -> Unit = {}) {
    enum class ToastAction { Undo, Redo }

    /** A plain class: showing the same text twice is two toasts. */
    class Toast(val text: String, val action: ToastAction? = null, val isError: Boolean = false)

    var today: LocalDate by mutableStateOf(Instant.now().local(settings.viewZone).toLocalDate())
        private set
    var selectedDay: LocalDate by mutableStateOf(today)
    var toast: Toast? by mutableStateOf(null)
    var canUndo by mutableStateOf(false)
        private set
    var canRedo by mutableStateOf(false)
        private set

    /** Read by every query so screens refresh after a change. */
    var layerColors by mutableStateOf(emptyMap<String, String>())
        private set
    var revision by mutableIntStateOf(0)
        private set

    /** False when the saved calendar could not be opened; nothing is written until it can. */
    var isReady = false
        private set

    private var engine = Engine()

    init {
        load()
    }

    fun load() {
        if (isReady) return
        try {
            val json = file.read()
            if (json != null) {
                try {
                    engine = Engine.fromSnapshot(json)
                } catch (_: EngineException) {
                    file.setAside()
                    toast = Toast("Your saved calendar couldn’t be read. It was kept aside and a new one started.", isError = true)
                }
            }
            isReady = true
            revision++
            layerColors = engine.layerColors()
        } catch (_: IOException) {
            toast = Toast("Your calendar can’t be opened right now. Close Tokizora and try again.", isError = true)
        }
    }

    /** Called when the app comes forward and twice a minute: follows midnight and zone changes. */
    fun refreshToday(now: Instant = Instant.now()) {
        load()
        settings.refreshDeviceZone()
        val next = now.local(settings.viewZone).toLocalDate()
        if (next == today) return
        if (selectedDay == today) selectedDay = next
        today = next
    }

    // Reading

    fun day(date: LocalDate, hourHeight: Double, seamHeight: Double): ProjectedDay? = query {
        engine.day(date, settings.viewZone, Engine.QuietConfig(settings.quietHoursCollapsed, hourHeight, seamHeight))
    }

    fun range(start: LocalDate, end: LocalDate): ProjectedRange? = query { engine.range(start, end, settings.viewZone) }

    val unscheduled: List<CalendarItem> get() = query { engine.unscheduled() }.orEmpty()

    /** One event as shown on the calendar, looked up around its start. */
    fun occurrence(id: String, start: Instant): TimedItem? {
        val day = start.local(settings.viewZone).toLocalDate()
        return range(day.minusDays(1), day.plusDays(1))?.days?.flatMap { it.timedItems }?.firstOrNull { it.occurrenceId == id }
    }

    /** The stored item for an id, e.g. the series behind one occurrence. */
    fun stored(id: String): CalendarItem? = query { engine.item(id) }

    /** The repeating item an occurrence belongs to. */
    fun series(item: CalendarItem): CalendarItem? = item.recurrenceMasterId?.let(::stored)

    /** A form for an item. An occurrence shows its series' rule, so that the form can change it. */
    fun draft(item: CalendarItem): ItemDraft =
        ItemDraft.of(series(item)?.let { item.copy(rrule = it.rrule) } ?: item, isNew = false, zone = settings.viewZone)

    fun search(query: String): List<SearchHit> =
        if (query.isBlank()) emptyList() else query { engine.search(query, settings.viewZone) }.orEmpty()

    /** The item as it would be after a drag, for `save`. */
    fun adjusted(item: CalendarItem, minutes: Int, lengthDeltaMin: Int): CalendarItem? =
        query { item.copy(timeMode = engine.adjusted(item.timeMode, settings.viewZone, minutes, lengthDeltaMin)) }

    fun findTime(options: FindTimeOptions): List<OpenTime> = query { engine.findTime(options, settings.viewZone) }.orEmpty()

    /** A form with a copy of an item, not saved yet. */
    fun duplicate(item: CalendarItem): ItemDraft? = query { ItemDraft.of(engine.duplicate(item), isNew = true, zone = settings.viewZone) }

    /** A trip day by day, or null once it is gone. */
    fun tripPlan(id: String): TripPlan? = query { engine.tripPlan(id, settings.viewZone) }

    class CalendarRow(val layer: Layer, val count: Int)

    /** Every calendar with how much is in it, a repeating item counting once. */
    val calendars: List<CalendarRow> get() {
        val counts = query { engine.items() }.orEmpty().filter { it.recurrenceMasterId == null }.groupingBy { it.calendarId }.eachCount()
        return query { engine.layers() }.orEmpty().map { CalendarRow(it, counts[it.id] ?: 0) }
            .sortedWith(compareBy({ !it.layer.isMain }, { it.layer.displayName }))
    }

    /** The calendars an item can go in: hidden ones only when it is already there. Empty when it can't be moved. */
    fun choices(draft: ItemDraft): List<Layer> {
        // The changed days of a series would stay behind.
        if (!draft.isNew && (draft.original.rrule != null || draft.isOccurrence)) return emptyList()
        val current = draft.item.calendarId
        val all = query { engine.layers() }.orEmpty()
        val main = if (all.none { it.isMain }) listOf(Layer("local", "Local")) else emptyList()
        val layers = main + all.filter { it.isWritable && (it.subscription.showOnHome || it.id == current) }
        if (layers.size < 2 || layers.none { it.id == current }) return emptyList()
        return layers.sortedWith(compareBy({ !it.isMain }, { it.displayName }))
    }

    fun nameProblem(name: String, layer: Layer?): String? = when {
        name.trim().length > 60 -> "Keep the name under 60 characters."
        query { engine.layers() }.orEmpty().any { it.id != layer?.id && it.displayName.equals(name.trim(), ignoreCase = true) } -> "You already have a calendar with that name."
        else -> null
    }

    /** Adds a calendar, or renames and recolours [layer]. */
    fun saveCalendar(layer: Layer?, name: String, color: String?): Boolean {
        val old = layer ?: Layer(Engine.newId("calendar"), name.trim())
        return change {
            it.saveLayer(old.copy(
                name = if (name.trim() == old.displayName) old.name else name.trim(),
                colorHex = color, subscription = old.subscription.copy(colorOverride = null),
            ))
        }
    }

    /** An `.ics` file to hand to another app: one item, one calendar, or everything. */
    fun export(item: String? = null, calendar: String? = null): IcsExport? =
        query { engine.exportIcs(item, calendar, settings.viewZone) }.also { if (it == null) fail("That couldn’t be exported.") }

    fun fail(text: String) {
        toast = Toast(text, isError = true)
    }

    fun parse(text: String, now: Instant = Instant.now()): ParsedQuickAdd? =
        if (text.isBlank()) null else query { engine.parse(text, now.local(settings.viewZone), settings.viewZone) }

    private fun <T> query(body: () -> T): T? {
        revision
        return try { body() } catch (_: EngineException) { null }
    }

    // Changing

    fun save(item: CalendarItem) = change { it.save(item) }
    fun save(item: CalendarItem, base: CalendarItem, scope: SeriesScope) = change { it.editSeries(base, item, scope, settings.viewZone) }
    fun removeFollowing(item: CalendarItem) = change { it.removeFollowing(item, settings.viewZone) }
    fun remove(item: CalendarItem) = change { it.remove(item) }
    fun removeSeries(item: CalendarItem) = change { it.delete(item.recurrenceMasterId ?: item.id) }
    fun toggleDone(item: CalendarItem) = save(item.copy(isCompleted = !item.isCompleted))

    fun runningLate(minutes: Int, now: Instant = Instant.now()) =
        change { it.shiftRemaining(now.local(settings.viewZone), minutes, settings.viewZone) }

    /**
     * "Running late" on an alert: moves that event and the rest of its day, in one undo step.
     * Returns how many moved, or null when the calendar could not be changed.
     */
    fun runningLate(start: Instant, minutes: Int, now: Instant = Instant.now()): Int? {
        val zone = settings.viewZone
        // The alert may be answered after the event began, or the evening before a midnight event.
        val from = if (now.local(zone).toLocalDate() == start.local(zone).toLocalDate()) minOf(now, start) else start
        var moved = 0
        val isDone = change { engine -> engine.shiftRemaining(from.local(zone), minutes, zone).also { moved = it.affectedIds.size } }
        return moved.takeIf { isDone }
    }

    fun importIcs(text: String): Boolean {
        var result: IcsImport? = null
        val isDone = change { engine -> engine.importIcs(text).also { result = it }.mutation }
        val import = result?.takeIf { isDone } ?: return false
        val isNew = import.imported + import.updated > 0
        val verb = if (import.imported > 0) "Added" else if (isNew) "Updated" else "Nothing new in"
        val failed = if (import.failed > 0) " ${import.failed} ${if (import.failed == 1) "item" else "items"} couldn’t be read." else ""
        toast = Toast("$verb “${import.layerName}”.$failed", if (isNew) ToastAction.Undo else null)
        return true
    }

    fun setShown(layer: Layer, isShown: Boolean) = change { it.subscribe(layer.id, layer.subscription.copy(showOnHome = isShown)) }
    fun removeCalendar(layer: Layer) = change { it.removeLayer(layer.id) }

    fun undo() = change(ToastAction.Redo) { it.undo() }
    fun redo() = change { it.redo() }

    private fun change(then: ToastAction = ToastAction.Undo, body: (Engine) -> MutationResult?): Boolean {
        if (!isReady) {
            load()
            return false
        }
        try {
            val result = body(engine) ?: return false
            canUndo = result.canUndo
            canRedo = result.canRedo
            revision++
            layerColors = engine.layerColors()
            toast = Toast(result.undoLabel, then.takeIf { result.affectedIds.isNotEmpty() })
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return false
        }
        try {
            file.write(engine.snapshot())
            onSaved()
        } catch (_: IOException) {
            toast = Toast("This change isn’t saved yet. Check that your phone has free space.", isError = true)
        }
        return true
    }

    private fun message(error: EngineException) = when (error.kind) {
        "itemNotFound" -> "That item no longer exists."
        "layerReadOnly" -> "This calendar is read-only for you."
        "invalidTimeRange" -> "The end is before the start."
        "seriesDaysFixed" -> "These repeat on set days, so they can’t all move to another day. Move only this one."
        "invalidIcs" -> "That isn’t a calendar (.ics) file."
        "invalidRecurrenceRule" -> "That repeat setting isn’t supported."
        else -> "That change couldn’t be made."
    }
}
