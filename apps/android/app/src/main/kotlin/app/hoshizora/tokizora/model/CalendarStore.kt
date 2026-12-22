package app.hoshizora.tokizora.model

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.hoshizora.tokizora.cloud.SyncedCalendar
import app.hoshizora.tokizora.core.Backup
import app.hoshizora.tokizora.core.BackupSummary
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.CloudConflict
import app.hoshizora.tokizora.core.CloudKeep
import app.hoshizora.tokizora.core.CloudStatus
import app.hoshizora.tokizora.core.DeviceContent
import app.hoshizora.tokizora.core.DayNote
import app.hoshizora.tokizora.core.DeviceLocale
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EnginePreferences
import app.hoshizora.tokizora.core.EngineException
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.HolidayCalendar
import app.hoshizora.tokizora.core.IcsExport
import app.hoshizora.tokizora.core.IcsImport
import app.hoshizora.tokizora.core.ItemTemplate
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.MutationResult
import app.hoshizora.tokizora.core.OpenTime
import app.hoshizora.tokizora.core.ParsedQuickAdd
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.ProjectedRange
import app.hoshizora.tokizora.core.RunLate
import app.hoshizora.tokizora.core.LifeLog
import app.hoshizora.tokizora.core.SkyCity
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TaskBuckets
import app.hoshizora.tokizora.core.TimedItem
import app.hoshizora.tokizora.core.TravelSettings
import app.hoshizora.tokizora.core.TravelState
import app.hoshizora.tokizora.core.TrashLine
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.Insights
import app.hoshizora.tokizora.core.WeekStart
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.YearPlan
import app.hoshizora.tokizora.core.isOutside
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.travelKey
import java.io.IOException
import app.hoshizora.tokizora.core.LightStop
import app.hoshizora.tokizora.core.minuteOfDay
import app.hoshizora.tokizora.core.TripText
import app.hoshizora.tokizora.core.isTrip
import app.hoshizora.tokizora.ui.SkyBackdrop
import app.hoshizora.tokizora.ui.cleanNote
import app.hoshizora.tokizora.ui.joinChoices
import app.hoshizora.tokizora.ui.SkyMark
import app.hoshizora.tokizora.ui.isDaylight
import app.hoshizora.tokizora.ui.skyMarks
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import kotlinx.serialization.json.JsonArray

/** App state: the engine, what is on screen, and saving. All engine calls from screens go through here. */
class CalendarStore(
    val settings: AppSettings,
    private val file: SnapshotFile,
    /** What the phone says about the clock and weeks. Tests use the default: 24-hour, Monday. */
    private val readLocale: () -> DeviceLocale = { DeviceLocale() },
    /** What the Backup card shows. The default is its own, so a test never touches the app’s. */
    val backup: BackupState = BackupState(MemoryStorage()),
    /** What a restore replaced, kept until the next restore. */
    private val kept: SnapshotFile = file.beside("tokizora.before-restore.json"),
    /** An import this big is worth a copy at once. */
    private val onBigImport: () -> Unit = {},
    private val onSaved: () -> Unit = {},
) {
    enum class ToastAction { Undo, Redo }

    /** A plain class: showing the same text twice is two toasts. */
    class Toast(val text: String, val action: ToastAction? = null, val isError: Boolean = false)

    var today: LocalDate by mutableStateOf(Instant.now().local(settings.viewZone).toLocalDate())
        private set
    private var day by mutableStateOf(today)
    var selectedDay: LocalDate
        get() = day
        set(value) {
            if (value == day) return
            day = value
            refreshTravel()
        }
    var toast: Toast? by mutableStateOf(null)
    var canUndo by mutableStateOf(false)
        private set
    var canRedo by mutableStateOf(false)
        private set

    /** Read by every query so screens refresh after a change. */
    var layerColors by mutableStateOf(emptyMap<String, String>())
        private set
    /** Every calendar's name as Calendars shows it, by id. */
    var calendarNames by mutableStateOf(emptyMap<String, String>())
        private set
    private var tick by mutableIntStateOf(0)
    var revision by mutableIntStateOf(0)
        private set

    var travel by mutableStateOf(TravelState())
        private set

    var locale by mutableStateOf(readLocale())
        private set
    val hour12 get() = locale.hour12

    /** The holiday calendars there are, each on or off. */
    var holidayCalendars by mutableStateOf(emptyList<HolidayCalendar>())
        private set

    /** The engine's preferences: week start, holidays and the like. */
    var preferences by mutableStateOf(EnginePreferences())
        private set

    /** The user's choice, else the phone's. */
    val weekStart: WeekStart get() = preferences.weekStart ?: locale.weekStart

    /** Planned events with no known starting place. */
    var noOrigin by mutableStateOf(emptySet<String>())
        private set

    /** Every calendar the phone keeps, shown or not. */
    var deviceCalendars by mutableStateOf(emptyList<DeviceCalendar>())
        private set
    private var device = DeviceContent()

    /** False when the saved calendar could not be opened; nothing is written until it can. */
    var isReady = false
        private set

    private var engine = Engine()

    /** Where the engine thinks the phone is. */
    private var toldZone = settings.deviceZone

    /** A backup file that was read, waiting for a yes before it replaces anything. Never saved: it may be large. */
    class Offer(val text: String, val summary: BackupSummary)
    var offer by mutableStateOf<Offer?>(null)
        private set

    /** What the last restore replaced, null when nothing is kept. */
    var keptSummary by mutableStateOf<BackupSummary?>(null)
        private set

    init {
        load()
        keptSummary = readKept()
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
            start(engine)
            // What has been in the Trash for a month goes for good; saving here keeps it from coming back after a restart.
            if (engine.purgeTrash() > 0) persist()
            didChange()
            refreshTravel()
        } catch (_: IOException) {
            toast = Toast("Your calendar can’t be opened right now. Close Tokizora and try again.", isError = true)
        }
    }

    /** Called when the app comes forward and twice a minute: follows midnight and zone changes. */
    fun refreshToday(now: Instant = Instant.now()) {
        load()
        settings.refreshDeviceZone()
        val next = now.local(settings.viewZone).toLocalDate()
        if (next != today) {
            if (day == today) day = next
            today = next
        }
        refreshLocale()
        refreshTravel()
        tick++
    }

    /** An engine that takes over (loaded, or swapped in by a restore) first hears what the phone says and shows. */
    private fun start(next: Engine) {
        engine = next
        toldZone = settings.deviceZone
        next.setDeviceLocale(locale, settings.deviceZone)
        next.setDevice(device)
    }

    /** The phone's clock or week may have been switched, or the phone moved, while the app was open. */
    private fun refreshLocale() {
        val now = readLocale()
        if (!isReady || now == locale && toldZone == settings.deviceZone) return
        toldZone = settings.deviceZone
        engine.setDeviceLocale(now, settings.deviceZone)
        if (now == locale) return
        locale = now
        didChange()
        onSaved()
    }

    // Reading

    fun day(date: LocalDate, hourHeight: Double, seamHeight: Double): ProjectedDay? = query {
        engine.day(date, settings.viewZone, Engine.QuietConfig(settings.quietHoursCollapsed, hourHeight, seamHeight))
    }

    fun range(start: LocalDate, end: LocalDate): ProjectedRange? = query { engine.range(start, end, settings.viewZone) }

    /** Days laid out for a timeline of this scale, as [day] does for one. */
    fun range(start: LocalDate, end: LocalDate, hourHeight: Double, seamHeight: Double): ProjectedRange? = query {
        engine.range(start, end, settings.viewZone, Engine.QuietConfig(settings.quietHoursCollapsed, hourHeight, seamHeight))
    }

    /** The whole weeks that show `month`: four to six of them, from the first day of the week. */
    fun month(month: YearMonth): ProjectedRange? = query { engine.month(month, settings.viewZone) }

    /** Every city the sky can be worked out for. Fixed, so read once. */
    val cities: List<SkyCity> by lazy { query { engine.cities() }.orEmpty() }

    /** The chosen city, if any. */
    val skyCity: SkyCity? get() = preferences.skyCity?.let { id -> cities.firstOrNull { it.id == id } }

    fun insights(start: LocalDate, end: LocalDate): Insights? = query { engine.insights(start, end, settings.viewZone) }

    /** A year at a glance; `calendars` null means all of them. */
    fun year(year: Int, calendars: Set<String>?): YearPlan? = query { engine.year(year, settings.viewZone, calendars?.toList()) }

    /** Sun and moon of each day from `start` to `end` in the chosen city: one read for a whole screen. Empty while none is chosen. */
    fun sky(start: LocalDate, end: LocalDate): Map<LocalDate, SkyDay> =
        if (skyCity == null) emptyMap() else query { engine.sky(start, end) }.orEmpty().associateBy { LocalDate.parse(it.date) }

    val taskBuckets: TaskBuckets get() = query { engine.taskBuckets(settings.viewZone) } ?: TaskBuckets()

    /** Where something without a date waits, null for what has a date. */
    fun sectionOf(id: String): TaskSection? = taskBuckets.sectionOf(id)

    fun moveTo(item: CalendarItem, section: TaskSection) = !refuse(item) && change { it.setBucket(item.id, section.span, settings.viewZone) }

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
        ItemDraft.of(series(item)?.let { item.copy(rrule = it.rrule) } ?: item, isNew = false, zone = settings.viewZone, travel = travel.plans[item.travelKey])

    /** The last time, the next ones and what is open for the words; nothing for blank ones. */
    fun searchLog(query: String): LifeLog =
        if (query.isBlank()) LifeLog() else query { engine.searchLog(query, settings.viewZone) } ?: LifeLog()

    /** The item as it would be after a drag, for `save`. */
    fun adjusted(item: CalendarItem, minutes: Int, lengthDeltaMin: Int, days: Int = 0): CalendarItem? =
        query { item.copy(timeMode = engine.adjusted(item.timeMode, settings.viewZone, minutes, lengthDeltaMin, days)) }

    fun findTime(options: FindTimeOptions): List<OpenTime> = query { engine.findTime(options, settings.viewZone) }.orEmpty()

    /** The open times as text for somebody; with [otherTz] it names their hours too. */
    fun freeTimesText(times: List<OpenTime>, otherTz: String? = null): String? =
        if (times.isEmpty()) null else query { engine.formatSlots(times, settings.viewZone, otherTz) }

    val templates: List<ItemTemplate> get() = query { engine.templates() }.orEmpty()

    /** [item] as a template named after its title, not saved yet. */
    fun templateFrom(item: CalendarItem): ItemTemplate? = query { engine.template(item) }

    /** A name that is taken replaces that template; a template without an id is new. */
    fun saveTemplate(template: ItemTemplate): Boolean {
        val tidy = template.copy(id = template.id.ifEmpty { Engine.newId("template") }, name = Templates.tidy(template.name))
        return tidy.name.isNotEmpty() && change { it.saveTemplate(tidy) }.also(::undoable)
    }

    fun deleteTemplate(id: String) = change { it.deleteTemplate(id) }.also(::undoable)

    /** A template command names no item, so the engine's result offers no undo; the history still has it. */
    private fun undoable(done: Boolean) {
        val said = toast
        if (done && said != null && !said.isError) toast = Toast(said.text, ToastAction.Undo)
    }

    /** The calendars a template can put its events in, the one it has now included. */
    fun templateCalendars(current: String): List<Layer> {
        val all = query { engine.layers() }.orEmpty()
        val main = if (all.none { it.isMain }) listOf(Layer("local", "Local")) else emptyList()
        return (main + all.filter { it.isWritable || it.id == current }).sortedWith(compareBy({ !it.isMain }, { it.displayName }))
    }

    /** A form with a copy of an item, not saved yet. */
    fun duplicate(item: CalendarItem): ItemDraft? = query { ItemDraft.of(engine.duplicate(item), isNew = true, zone = settings.viewZone) }

    /** The trips that are not over, and [current] whatever it is: what an item can be put on. */
    fun openTrips(current: String?): List<CalendarItem> =
        query { engine.items().filter { it.isTrip && (it.id == current || engine.tripPlan(it.id, settings.viewZone).isOver.not()) } }.orEmpty()

    /** Everything that could be put on the trip [id] and matches [text]. */
    fun joinable(id: String, text: String): List<CalendarItem> =
        query { joinChoices(engine.items(), id, today, settings.viewZone, text) }.orEmpty()

    fun tripText(id: String, isMarkdown: Boolean): TripText? = query { engine.tripText(id, settings.viewZone, isMarkdown) }

    /** A copy on [date] (at [startMin] for timed items), saved at once as one undo step. */
    fun duplicateTo(item: CalendarItem, date: LocalDate, startMin: Int?): Boolean {
        val isDone = change { it.create(it.duplicateTo(item, date, startMin, settings.viewZone)) }
        if (isDone) toast = Toast("Duplicated to ${date.text("EEE, MMM d")}", ToastAction.Undo)
        return isDone
    }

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

    /** One calendar, or null once it is gone. */
    fun layer(id: String): Layer? = query { engine.layers() }?.firstOrNull { it.id == id }

    /** Adds a calendar, or renames and recolours [layer]; [alertLead] is its own notice for events that have none. */
    fun saveCalendar(layer: Layer?, name: String, color: String?, alertLead: Int? = layer?.subscription?.alertLeadMin): Boolean {
        val old = layer ?: Layer(Engine.newId("calendar"), name.trim())
        return change {
            it.saveLayer(old.copy(
                name = if (name.trim() == old.displayName) old.name else name.trim(),
                colorHex = color, subscription = old.subscription.copy(colorOverride = null, alertLeadMin = alertLead),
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

    fun save(item: CalendarItem, travel: Engine.TravelChange? = null) = !refuse(item) && change { it.save(item, travel, settings.viewZone) }
    fun save(item: CalendarItem, base: CalendarItem, scope: SeriesScope, travel: Engine.TravelChange? = null) =
        !refuse(item) && change { it.editSeries(base, item, scope, settings.viewZone, travel) }

    /** Holidays and the phone's events are shown here, not owned: the core refuses them, and so do we, kindly. */
    private fun refuse(item: CalendarItem): Boolean = item.isOutside.also { if (it) fail("That one can’t be changed here.") }

    /** Switches holiday calendars on and off, in the calendar's own order. The switch shows what happened: no toast. */
    fun setHolidays(countries: Set<String>) {
        val ordered = holidayCalendars.map { it.country }.filter { it in countries }
        if (change { engine -> engine.editPreferences { it.copy(holidays = ordered) } }) toast = null
    }
    /** Off: an event that is in several calendars is shown once. The switch shows what happened: no toast. */
    fun setShowEveryCopy(isOn: Boolean) {
        if (change { engine -> engine.editPreferences { it.copy(showEveryCopy = isOn) } }) toast = null
    }

    fun setTravel(change: Engine.TravelChange) = change { it.setTravel(change) }

    /** `null` turns the moon and sun off. The row itself shows what happened, so no toast. */
    fun setSkyCity(id: String?) {
        if (change { engine -> engine.editPreferences { it.copy(skyCity = id) } }) toast = null
    }

    fun setGoldenAboveHorizon(isOn: Boolean) {
        if (change { engine -> engine.editPreferences { it.copy(goldenAboveHorizon = isOn) } }) toast = null
    }

    /** The bands of light for the timeline of [date]: none unless asked for, without a city or when the city's clock is not the one on screen. */
    fun skyMarksOn(date: LocalDate): List<SkyMark> {
        val city = skyCity?.takeIf { settings.showSkyBands } ?: return emptyList()
        val zone = runCatching { ZoneId.of(city.tz) }.getOrNull() ?: return emptyList()
        return sky(date, date)[date]?.let { skyMarks(it, date, settings.viewZone, zone) }.orEmpty()
    }

    private var light: Pair<Triple<LocalDate, ZoneId, String?>, List<LightStop>>? = null

    /** How light it is through [date] in the zone on screen, every quarter hour. Read again only for another day, zone or city. */
    fun skyLight(date: LocalDate): List<LightStop> {
        val key = Triple(date, settings.viewZone, preferences.skyCity)
        light?.takeIf { it.first == key }?.let { return it.second }
        return (query { engine.skyLight(date, settings.viewZone) }.orEmpty()).also { light = key to it }
    }

    /** Whether the sun is up enough for Asazora; looked at again on every half-minute refresh. */
    fun isDaylightNow(): Boolean {
        tick
        val now = Instant.now().local(settings.viewZone)
        return isDaylight(skyLight(now.toLocalDate()), now.minuteOfDay)
    }

    /** The light of [date] for a timeline to be drawn on, only with Dynamic sky. */
    fun skyBackdrop(date: LocalDate): SkyBackdrop? = if (settings.appearance == Appearance.DynamicSky) SkyBackdrop(skyLight(date)) else null

    /** `null` follows the phone. The switch itself shows what happened, so no toast. */
    fun setWeekStart(start: WeekStart?) {
        if (change { engine -> engine.editPreferences { it.copy(weekStart = start) } }) toast = null
    }
    fun setTravel(settings: TravelSettings) {
        // The switch itself shows what happened.
        if (settings != travel.settings && change { it.setTravel(settings) }) toast = null
    }

    /** What the phone's own calendars hold now. Shown, never saved with Tokizora's. */
    fun setDevice(read: DeviceRead) {
        deviceCalendars = read.calendars
        if (read.content == device) return
        device = read.content
        query { engine.setDevice(device) }
        revision++
        onSaved()
    }

    /**
     * Works out travel times around today and the day on screen. The estimates are built in, so
     * this is instant; the engine skips what it already knows.
     */
    private fun refreshTravel() {
        if (updateTravel()) persist()
    }

    private fun updateTravel(): Boolean {
        val isNeeded = isReady && travel.settings.enabled && travel.plans.isNotEmpty()
        // The engine looks two weeks around each day.
        val results = if (isNeeded) setOf(today, day).mapNotNull { query { engine.refreshDemoTravel(it, it, settings.viewZone) } } else emptyList()
        noOrigin = results.flatMap { it.noOrigin }.toSet()
        return results.any { it.updated }.also { if (it) didChange() }
    }

    private fun didChange() {
        revision++
        layerColors = engine.layerColors()
        calendarNames = query { engine.layers() }.orEmpty().associate { it.id to it.displayName }
        travel = query { engine.travel() } ?: TravelState()
        preferences = query { engine.preferences() } ?: EnginePreferences()
        holidayCalendars = query { engine.holidayCalendars() }.orEmpty()
    }
    fun removeFollowing(item: CalendarItem) = !refuse(item) && change { it.removeFollowing(item, settings.viewZone) }.also { trashed(it, item.title) }
    fun remove(item: CalendarItem) = !refuse(item) && change { it.remove(item, settings.viewZone) }.also { trashed(it, item.title) }
    fun removeSeries(item: CalendarItem) = !refuse(item) && change { it.delete(item.recurrenceMasterId ?: item.id) }.also { trashed(it, item.title) }

    /** The undo note after a deletion says where it went; the title is only there when it fits one line. */
    private fun trashed(done: Boolean, title: String) {
        val said = toast
        if (done && said != null && !said.isError) toast = Toast(Trash.movedNote(title.ifBlank { "Untitled" }.take(40)), said.action)
    }

    val trash: List<TrashLine> get() = query { engine.trash() }.orEmpty()

    /** Puts one back; the note has Undo like any change. */
    fun restore(id: String) = change { it.restoreFromTrash(id) }

    /** Deletes one thing (or everything, with no id) for good. There is no undo, so the note has none. */
    fun deleteForGood(id: String?) {
        if (!isReady) return
        try {
            engine.purgeTrash(id, all = id == null)
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return
        }
        didChange()
        persist()
    }
    /** Ticking off something that comes back some days after says when ("Next: Dec 27"); one undo takes both back. */
    fun toggleDone(item: CalendarItem): Boolean {
        val known = if (!item.isCompleted && item.repeatAfterDays != null) query { engine.items() }?.map { it.id }?.toSet() else null
        if (!save(item.copy(isCompleted = !item.isCompleted))) return false
        val next = known?.let { ids -> query { engine.items() }?.firstOrNull { it.id !in ids } } ?: return true
        nextDate(next)?.let { toast = Toast("Next: ${it.text("MMM d")}", ToastAction.Undo) }
        return true
    }

    /** The day the next one waits for: its date, or for something without one the day its week or month starts from. */
    private fun nextDate(item: CalendarItem): LocalDate? = item.firstDay(settings.viewZone) ?: item.bucket?.from?.let(LocalDate::parse)

    /** The old choice: everything still ahead today moves, flexible or not. */
    fun moveEverything(minutes: Int, now: Instant = Instant.now()) =
        change { it.shiftRemaining(now.local(settings.viewZone), minutes, settings.viewZone) }

    /**
     * Moves what may move, from [from] up to the next fixed plan, in one undo step. The toast is the core's
     * summary (it says what stayed and why); with nothing moved it is a plain note. Null when it could not be done.
     */
    fun runLate(minutes: Int, from: Instant = Instant.now()): RunLate? {
        val zone = settings.viewZone
        var late: RunLate? = null
        val isDone = change { engine -> engine.runLate(from.local(zone), minutes, zone).also { late = it }.result }
        val result = late ?: return null
        toast = Toast(result.summary, ToastAction.Undo.takeIf { isDone })
        return result
    }

    /** From an alert: it may be answered after the event began, or the evening before a midnight event. */
    fun runLate(minutes: Int, start: Instant, now: Instant = Instant.now()): RunLate? =
        runLate(minutes, if (now.local(settings.viewZone).toLocalDate() == start.local(settings.viewZone).toLocalDate()) minOf(now, start) else start)

    fun importIcs(text: String): Boolean {
        var result: IcsImport? = null
        val isDone = change { engine -> engine.importIcs(text).also { result = it }.mutation }
        val import = result?.takeIf { isDone } ?: return false
        if (import.imported + import.updated >= BIG_IMPORT) onBigImport()
        val isNew = import.imported + import.updated > 0
        val verb = if (import.imported > 0) "Added" else if (isNew) "Updated" else "Nothing new in"
        val failed = if (import.failed > 0) " ${import.failed} ${if (import.failed == 1) "item" else "items"} couldn’t be read." else ""
        toast = Toast("$verb “${import.layerName}”.$failed", if (isNew) ToastAction.Undo else null)
        return true
    }

    // Backups

    /** The whole calendar as a file, or null (and a toast) when there is nothing in it. */
    fun prepareBackup(): Backup? {
        if (!isReady) {
            load()
            return null
        }
        val made = query { engine.exportBackup(settings.viewZone) }
        if (made == null) fail("That couldn’t be backed up.")
        else if (made.summary.isEmpty) toast = Toast("Nothing to back up yet.")
        else return made
        return null
    }

    /** Makes the backup again and hands its text to [write] (the file the picker chose); nothing is written if there is none. */
    fun backupTo(write: (String) -> Boolean) {
        val made = prepareBackup() ?: return
        if (!write(made.text)) return fail("That file couldn’t be saved.")
        backup.succeeded(System.currentTimeMillis(), inFolder = false)
        toast = Toast("Backup saved.")
    }

    /** Reads what a file holds and asks. Nothing changes until [restore]. */
    fun ask(text: String): Boolean {
        val summary = try {
            Engine().inspectBackup(text, settings.viewZone)
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return false
        }
        offer = Offer(text, summary)
        return true
    }

    fun cancelRestore() {
        offer = null
    }

    /** Asks about the file that was kept at the last restore. */
    fun askBringBack(): Boolean {
        val text = try { kept.read() } catch (_: IOException) { null }
        if (text == null) {
            fail("That copy couldn’t be found.")
            return false
        }
        return ask(text)
    }

    /**
     * Replaces the calendar with the file that was asked about. The new calendar is made on a second
     * engine; what it replaces is kept on disk first, then the new one is saved, and only then does it
     * take over. Any failure leaves memory and files as they were.
     */
    fun restore(): Boolean {
        val chosen = offer ?: return false
        offer = null
        if (!isReady) {
            load()
            return false
        }
        val next: Engine
        val replaced: Backup?
        try {
            next = Engine.fromSnapshot(engine.snapshot())
            replaced = next.restoreBackup(chosen.text, settings.viewZone).replaced
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return false
        }
        // The older kept copy is put back if saving fails: it is only replaced when something was there.
        val before = try { kept.read() } catch (_: IOException) { null }
        try {
            if (replaced != null) kept.write(replaced.text)
        } catch (_: IOException) {
            fail("Your calendar wasn’t changed: the one you have now couldn’t be kept first. Check that your device has free space.")
            return false
        }
        try {
            file.write(next.snapshot())
        } catch (_: IOException) {
            try {
                if (replaced != null) if (before != null) kept.write(before) else kept.delete()
            } catch (_: IOException) {
                // The kept copy stays the newer one, which is still the calendar that is on screen.
            }
            fail("Your calendar wasn’t changed: the backup couldn’t be saved. Check that your device has free space.")
            return false
        }
        takeOver(next)
        if (replaced != null) keptSummary = replaced.summary
        toast = Toast("Calendar restored.")
        return true
    }

    /** What follows saving a replacement engine: it takes over, the undo history is gone, every screen and widget redraws. */
    private fun takeOver(next: Engine) {
        start(next)
        canUndo = false
        canRedo = false
        didChange()
        onSaved()
        refreshTravel()
    }

    /**
     * The first-run sheet's choices, applied at most as one change of the preferences and not as an
     * edit: a fresh engine made from the saved calendar takes over, so there is nothing to undo and no
     * toast. Returns false when something went wrong (a message is shown); true also when nothing changed.
     */
    fun applySetup(weekStart: WeekStart?, holidays: Set<String>): Boolean {
        if (!isReady) return false
        val ordered = holidayCalendars.map { it.country }.filter { it in holidays }
        val saved: String
        val next: Engine
        try {
            val staged = Engine.fromSnapshot(engine.snapshot())
            if (staged.editPreferences { it.copy(weekStart = weekStart, holidays = ordered) } == null) return true
            // The engine that takes over starts from the saved text, so the edit is no undo step in it either.
            saved = staged.snapshot()
            next = Engine.fromSnapshot(saved)
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return false
        }
        try {
            file.write(saved)
        } catch (_: IOException) {
            fail("Your choices weren’t saved. Check that your device has free space.")
            return false
        }
        takeOver(next)
        return true
    }

    private fun readKept(): BackupSummary? = try {
        kept.read()?.let { Engine().inspectBackup(it, settings.viewZone) }
    } catch (_: IOException) {
        null
    } catch (_: EngineException) {
        null
    }

    fun setShown(layer: Layer, isShown: Boolean) = change { it.subscribe(layer.id, layer.subscription.copy(showOnHome = isShown)) }
    fun removeCalendar(layer: Layer) = change { it.removeLayer(layer.id) }.also { trashed(it, layer.displayName) }

    /** A day's note: a blank text deletes it (or adds nothing). The toast's Undo takes it back. */
    fun saveNote(date: LocalDate, raw: String, id: String? = null): Boolean {
        val text = cleanNote(raw)
        if (text.isEmpty()) return id == null || deleteNote(id)
        return change { it.saveDayNote(DayNote(id ?: Engine.newId("note"), date.toString(), text)) }
    }

    fun deleteNote(id: String) = change { it.deleteDayNote(id) }

    fun undo() = change(ToastAction.Redo) { it.undo() }
    fun redo() = change { it.redo() }

    // Account sync. The records only pass through; `CloudSync` runs it.

    /** What the engine knows of the sync: its account, unsent changes, conflicts. */
    val cloud: CloudStatus get() = query { engine.cloudStatus() } ?: CloudStatus()

    /** Starts syncing with an account, or stops with null. The calendar stays either way. */
    fun link(userId: String?) {
        if (!isReady || engine.cloudStatus().userId == userId) return
        engine.cloudUnlink()
        if (userId != null) engine.cloudLink(userId)
        revision++
        persist()
    }

    val synced: SyncedCalendar = object : SyncedCalendar {
        override val cursor get() = engine.cloudStatus().cursor
        override fun toPush(nowMs: Long) = engine.cloudPush(nowMs)

        override fun apply(records: JsonArray, cursor: Long) {
            val applied = engine.cloudApply(records, cursor)
            if (applied.changed) {
                didChange()
                updateTravel()
            }
            if (applied.conflictIds.isNotEmpty()) toast = Toast("Changed on two devices. Choose a version in Settings, Sync.")
            persist(isShown = applied.changed)
        }

        override fun pushed(sent: JsonArray, taken: JsonArray) {
            engine.cloudPushed(sent, taken)
            revision++
            persist(isShown = false)
        }
    }

    /** Settles an item that was changed on two devices. */
    fun resolve(conflict: CloudConflict, keep: CloudKeep) {
        change { it.cloudResolve(conflict.itemId, keep) }
        // The other version stayed: no edit, but one conflict less to keep.
        if (keep == CloudKeep.Theirs) {
            revision++
            persist()
        }
    }

    /** Leaves nothing on this phone. False (and a message) when that could not be saved. */
    fun clear(): Boolean {
        val next = Engine()
        try {
            file.write(next.snapshot())
        } catch (_: IOException) {
            fail("The calendar is still on this device: it couldn’t be removed.")
            return false
        }
        kept.delete()
        keptSummary = null
        takeOver(next)
        return true
    }

    private fun change(then: ToastAction = ToastAction.Undo, body: (Engine) -> MutationResult?): Boolean {
        if (!isReady) {
            load()
            return false
        }
        try {
            val result = body(engine) ?: return false
            canUndo = result.canUndo
            canRedo = result.canRedo
            didChange()
            updateTravel()
            toast = Toast(result.undoLabel, then.takeIf { result.affectedIds.isNotEmpty() })
        } catch (e: EngineException) {
            toast = Toast(message(e), isError = true)
            return false
        }
        persist()
        return true
    }

    /** [isShown]: widgets and alerts may look different now. */
    private fun persist(isShown: Boolean = true) {
        try {
            file.write(engine.snapshot())
            if (isShown) onSaved()
        } catch (_: IOException) {
            toast = Toast("This change isn’t saved yet. Check that your device has free space.", isError = true)
        }
    }

    private companion object {
        const val BIG_IMPORT = 20
    }

    private fun message(error: EngineException) = when (error.kind) {
        "itemNotFound" -> "That item no longer exists."
        "layerReadOnly" -> "This calendar is read-only for you."
        "invalidTimeRange" -> "The end is before the start."
        "seriesDaysFixed" -> "These repeat on set days, so they can’t all move to another day. Move only this one."
        "invalidIcs" -> "That isn’t a calendar (.ics) file."
        "invalidBackup" -> Backups.sentence(error.detail)
        "invalidRecurrenceRule" -> "That repeat setting isn’t supported."
        else -> "That change couldn’t be made."
    }
}
