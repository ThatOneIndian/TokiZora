package app.hoshizora.tokizora.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EngineException
import app.hoshizora.tokizora.core.MutationResult
import app.hoshizora.tokizora.core.ParsedQuickAdd
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.ProjectedRange
import app.hoshizora.tokizora.core.TimedItem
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

    fun parse(text: String, now: Instant = Instant.now()): ParsedQuickAdd? =
        if (text.isBlank()) null else query { engine.parse(text, now.local(settings.viewZone), settings.viewZone) }

    private fun <T> query(body: () -> T): T? {
        revision
        return try { body() } catch (_: EngineException) { null }
    }

    // Changing

    fun save(item: CalendarItem) = change { it.save(item) }
    fun remove(item: CalendarItem) = change { it.remove(item) }
    fun removeSeries(item: CalendarItem) = change { it.delete(item.recurrenceMasterId ?: item.id) }
    fun toggleDone(item: CalendarItem) = save(item.copy(isCompleted = !item.isCompleted))

    fun runningLate(minutes: Int, now: Instant = Instant.now()) =
        change { it.shiftRemaining(now.local(settings.viewZone), minutes, settings.viewZone) }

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
        "invalidRecurrenceRule" -> "That repeat setting isn’t supported."
        else -> "That change couldn’t be made."
    }
}
