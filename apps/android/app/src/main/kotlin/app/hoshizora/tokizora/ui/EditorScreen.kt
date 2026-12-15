@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package app.hoshizora.tokizora.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ChecklistItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TravelMode
import app.hoshizora.tokizora.core.TravelOrigin
import app.hoshizora.tokizora.core.TravelPlan
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.countsDown
import app.hoshizora.tokizora.core.isMovable
import app.hoshizora.tokizora.core.withCountdown
import app.hoshizora.tokizora.core.withMovable
import app.hoshizora.tokizora.core.ItemTemplate
import app.hoshizora.tokizora.core.durationText
import app.hoshizora.tokizora.core.isOutside
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.core.travelKey
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.net.toUri
import app.hoshizora.tokizora.model.AlertChoices
import app.hoshizora.tokizora.model.Alarms
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import app.hoshizora.tokizora.model.Repeat
import app.hoshizora.tokizora.model.TaskSection
import app.hoshizora.tokizora.model.When
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset

val COLORS = listOf("#7C9EF8" to "Periwinkle", "#E684A7" to "Rose", "#E8C87A" to "Gold", "#64D2C5" to "Teal", "#F07178" to "Coral")
private val KINDS = listOf(ItemKind.Event to "Event", ItemKind.Task to "Task", ItemKind.TbdDraft to "To be decided", ItemKind.Context to "Trip or theme")

@Composable
fun EditorScreen(draft: ItemDraft, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    var failure by remember { mutableStateOf<String?>(null) }
    var askLeave by rememberSaveable { mutableStateOf(false) }
    val titleFocus = remember { FocusRequester() }
    fun change(next: ItemDraft) = screens.change(next)
    fun edit(body: (CalendarItem) -> CalendarItem) = change(draft.copy(item = body(draft.item)))
    fun close() = screens.open(null)
    fun leave() = if (screens.isDraftChanged) askLeave = true else close()
    fun finish(done: Boolean) {
        if (done) close() else failure = store.toast?.text ?: "That change couldn’t be made."
    }
    var askScope by remember { mutableStateOf(emptyList<SeriesScope>()) }
    fun save(scope: SeriesScope) = finish(store.save(draft.build(), draft.original, scope, draft.travelChange))
    fun save() {
        val item = draft.build()
        if (store.series(item) == null) return finish(store.save(item, draft.travelChange))
        val scopes = SeriesScope.choices(draft.original, item)
        when (scopes) {
            emptyList<SeriesScope>() -> finish(draft.travelChange?.let(store::setTravel) ?: true)
            listOf(SeriesScope.One) -> save(SeriesScope.One)
            else -> askScope = scopes
        }
    }
    var zonePage by remember { mutableStateOf<Int?>(null) }
    zonePage?.let { which ->
        ZonePicker(if (which == 0) "Leaves in" else "Arrives in", "Zone on screen (${store.settings.viewZone.city})", draft.item.zones.getOrNull(which), { zonePage = null }) { id ->
            edit { i -> i.copy(zones = i.zones.toMutableList().also { it[which] = id ?: store.settings.viewZone.id }) }
            zonePage = null
        }
        return
    }
    BackHandler { leave() }

    Scaffold(
        Modifier.fillMaxSize().imePadding(), containerColor = theme.sky,
        topBar = {
            TopAppBar(
                { Text(if (draft.isNew) "New item" else "Edit", style = ui(18, 600)) },
                navigationIcon = { IconButton(::leave) { Icon(Icons.Default.Close, "Cancel") } },
                actions = {
                    TextButton({ save() }, Modifier.testTag("editor-save"), enabled = draft.problem == null) {
                        Text("Save", style = ui(16, 600))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = theme.sky),
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(16.dp)) {
            val item = draft.item
            (failure ?: draft.problem?.takeIf { item.title.isNotBlank() })?.let { Note(it, isError = true) }
            if (draft.isOccurrence) Note("Part of a repeating series. You choose which ones change when you save.")
            Card {
                Field(item.title, "Title", Modifier.focusRequester(titleFocus).testTag("editor-title"), size = 18) { edit { i -> i.copy(title = it) } }
                Choice("Type", KINDS, item.kind) { edit { i -> i.copy(kind = it) } }
                val calendars = store.choices(draft)
                if (calendars.isNotEmpty()) Choice("Calendar", calendars.map { it.id to it.displayName }, item.calendarId) { edit { i -> i.copy(calendarId = it) } }
                copiesNote(item.copies)?.let { Note("$it. Only this one changes.") }
                if (item.kind == ItemKind.Task) Switching("Done", item.isCompleted) { edit { i -> i.copy(isCompleted = it) } }
            }
            TimeCard(draft, store, ::change)
            TripCard(item, store, { change -> edit(change) }) { zonePage = it }
            if (draft.mode == When.Fixed || draft.mode == When.Floating) {
                val isAuto = store.travel.settings.enabled && draft.travel != null
                BufferCard(item.buffers, isAuto) { edit { i -> i.copy(buffers = it) } }
                TravelCard(draft, store, isAuto) { change(draft.copy(travel = it)) }
                Card {
                    val calendar = store.layer(item.calendarId)
                    val first = AlertChoices.inherited(calendar?.displayName.orEmpty(), calendar?.subscription?.alertLeadMin, store.settings.alertLead)
                    // No alert, nothing to ring: the choice goes with it.
                    Choice("Alert", AlertChoices.options(item.alertLeadMin, first), item.alertLeadMin) { edit { i -> i.copy(alertLeadMin = it, isUrgent = i.isUrgent && (it ?: 0) >= 0) } }
                    if ((item.alertLeadMin ?: 0) >= 0) AlarmRow(item.isUrgent, store) { edit { i -> i.copy(isUrgent = it) } }
                    Note(if (store.settings.alertsOn) "Counted from when prep and travel begin." else "Alerts are off. Turn them on in Settings to get this one.")
                }
            }
            Card {
                Field(item.location, "Location") { edit { i -> i.copy(location = it) } }
                Field(item.notes, "Notes", isMultiline = true) { edit { i -> i.copy(notes = it) } }
                // A calendar with a color colors everything in it.
                if (draft.mode != When.Floating && item.calendarId !in store.layerColors) {
                    val custom = item.colorHex?.takeIf { hex -> COLORS.none { it.first == hex } }?.let { listOf(it to "Custom") }.orEmpty()
                    Choice("Color", listOf(null to "Automatic") + COLORS + custom, item.colorHex) { edit { i -> i.copy(colorHex = it) } }
                }
            }
            if (draft.mode != When.Unscheduled) Card {
                Switching("Tentative", item.isTentative, Modifier.testTag("editor-tentative")) { edit { i -> i.copy(isTentative = it) } }
                Note("Holds its time, but may still change.")
                if (draft.mode != When.AllDay) {
                    Switching("Can move if I’m late", item.isMovable, Modifier.testTag("editor-movable")) { edit { i -> i.withMovable(it) } }
                    Note("Running late may move it.")
                }
                if (draft.canCountDown) {
                    Switching("Count down the days", item.countsDown, Modifier.testTag("editor-countdown")) { edit { i -> i.withCountdown(it) } }
                    Note("Shows how many days are left, also in the Countdown widget.")
                }
            }
            if (item.kind == ItemKind.Task || item.checklist.isNotEmpty()) ChecklistCard(item.checklist) { edit { i -> i.copy(checklist = it) } }
            if (!draft.isNew) DeleteCard(draft, store, screens, ::finish)
        }
    }
    if (askScope.isNotEmpty()) ScopeDialog("Change repeating item?", askScope, { askScope = emptyList() }) { save(it) }
    if (askLeave) {
        AlertDialog(
            { askLeave = false }, containerColor = theme.elevated,
            title = { Text(if (draft.isNew) "Discard this item?" else "Discard your changes?", style = ui(20, 600)) },
            confirmButton = { TextButton({ askLeave = false; close() }) { Text("Discard", color = theme.coralText) } },
            dismissButton = { TextButton({ askLeave = false }) { Text("Keep editing") } },
        )
    }
    LaunchedEffect(Unit) { if (draft.isNew && draft.item.title.isEmpty()) titleFocus.requestFocus() }
}

/** **Ring like an alarm**; the first time it is turned on, Android 14 and later may need the full-screen permission, which is explained in words. */
@Composable
fun AlarmRow(isOn: Boolean, store: CalendarStore, change: (Boolean) -> Unit) {
    val context = LocalContext.current
    var isAsking by remember { mutableStateOf(false) }
    Switching("Ring like an alarm", isOn, Modifier.testTag("editor-urgent")) {
        change(it)
        val manager = context.getSystemService(NotificationManager::class.java)
        if (it && Alarms.shouldAskFullScreen(Build.VERSION.SDK_INT, Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent(), store.settings.askedFullScreenIntent)) {
            store.settings.askedFullScreenIntent = true
            isAsking = true
        }
    }
    Note("Full screen with sound, for up to 5 minutes.")
    if (isAsking) {
        AlertDialog(
            { isAsking = false }, containerColor = LocalTheme.current.elevated,
            title = { Text("Open over the lock screen?", style = ui(20, 600)) },
            text = { Text("To fill the screen when it rings, Tokizora needs your permission. Without it, the alarm still rings as a notification with sound.", style = ui(15)) },
            confirmButton = {
                TextButton({
                    isAsking = false
                    context.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:${context.packageName}".toUri()))
                }) { Text("Open settings", color = LocalTheme.current.goldText) }
            },
            dismissButton = { TextButton({ isAsking = false }) { Text("Not now") } },
        )
    }
}

@Composable
private fun TimeCard(draft: ItemDraft, store: CalendarStore, change: (ItemDraft) -> Unit) = Card {
    val theme = LocalTheme.current
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        When.entries.forEachIndexed { i, mode ->
            SegmentedButton(
                draft.mode == mode, { change(draft.withMode(mode)) }, SegmentedButtonDefaults.itemShape(i, When.entries.size),
                icon = { }, colors = SegmentedButtonDefaults.colors(activeBorderColor = theme.gold, inactiveContainerColor = theme.elevated),
            ) { CappedText(1.15f) { Text(mode.label, style = ui(13, 500), maxLines = 1) } }
        }
    }
    Note(draft.mode.explanation)
    if (draft.mode == When.Unscheduled) {
        Waits(draft, store, change)
        return@Card RepeatRows(draft, change)
    }
    val hasClock = draft.mode != When.AllDay
    Moment("Starts", draft.start, hasClock) { change(draft.withStart(it)) }
    Moment("Ends", draft.end, hasClock) { change(draft.copy(end = it)) }
    RepeatRows(draft, change)
}

/** Where something without a date waits; Later is only shown for what already waits there. */
@Composable
private fun Waits(draft: ItemDraft, store: CalendarStore, change: (ItemDraft) -> Unit) {
    val bucket = draft.item.bucket
    val current = if (!draft.isNew && bucket == draft.original.bucket) store.sectionOf(draft.item.id) ?: TaskSection.of(bucket) else TaskSection.of(bucket)
    val options = TaskSection.entries.filter { it.canChoose || it == current }.map { it to it.label }
    Choice("Waits in", options, current, Modifier.testTag("editor-waits")) { change(draft.copy(item = draft.item.copy(bucket = it.bucket(store.today)))) }
}

/** The days it comes back on, or some days after it is done, and for a yearly item the year it counts from. */
@Composable
private fun RepeatRows(draft: ItemDraft, change: (ItemDraft) -> Unit) {
    val isUndated = draft.mode == When.Unscheduled
    if (isUndated && !draft.canRepeatAfter) return
    if (!isUndated && draft.isOccurrence && draft.original.rrule == null) return
    val rule = draft.item.rrule
    val rules = if (isUndated) listOf(Repeat.Never) else Repeat.entries
    val custom = if (isUndated || Repeat.entries.any { it.rule == rule }) emptyList() else listOf(rule to "Custom")
    val days = if (draft.canRepeatAfter) listOf(AFTER_DONE to "Days after it is done…") else emptyList()
    Choice("Repeats", rules.map { it.rule to it.label } + custom + days, if (draft.repeatsAfterDone) AFTER_DONE else rule, Modifier.testTag("editor-repeat")) {
        change(if (it == AFTER_DONE) draft.repeatAfter(true) else draft.repeatAfter(false).let { next -> next.copy(item = next.item.copy(rrule = it)) })
    }
    if (draft.repeatsAfterDone) {
        Field(draft.afterDaysText, "Days", Modifier.testTag("editor-after-days"), options = KeyboardOptions(keyboardType = KeyboardType.Number)) { text ->
            change(draft.copy(afterDaysText = text.filter(Char::isDigit).take(3)))
        }
        Note("The next one appears when you tick this off.")
    }
    if (draft.isYearly) {
        Field(draft.startYearText, "Counts from", Modifier.testTag("editor-start-year"), options = KeyboardOptions(keyboardType = KeyboardType.Number)) { text ->
            change(draft.copy(startYearText = text.filter(Char::isDigit).take(4)))
        }
        Note("Adds the number to the title: 25th Birthday.")
    }
}

private const val AFTER_DONE = "after-done"

/** A copy on another day, at the same clock time unless changed; nothing opens, the toast says where it went. */
@Composable
private fun DuplicateToDialog(draft: ItemDraft, store: CalendarStore, close: () -> Unit) {
    val hasClock = draft.mode == When.Fixed || draft.mode == When.Floating
    val first = if (draft.mode == When.Unscheduled) LocalDate.now(store.settings.viewZone).atStartOfDay() else draft.start
    var target by rememberSaveable { mutableStateOf(first) }
    AlertDialog(
        close, containerColor = LocalTheme.current.elevated,
        title = { Text("Duplicate to", style = ui(20, 600)) },
        text = { Moment("Day", target, hasClock) { target = it } },
        confirmButton = {
            TextButton({ close(); store.duplicateTo(draft.build(), target.toLocalDate(), if (hasClock) target.hour * 60 + target.minute else null) }, Modifier.testTag("duplicate-to-save")) {
                Text("Duplicate")
            }
        },
        dismissButton = { TextButton(close) { Text("Cancel") } },
    )
}

/** A date and, unless all day, a clock time; each opens its own picker. */
@Composable
private fun Moment(label: String, value: LocalDateTime, hasClock: Boolean, change: (LocalDateTime) -> Unit) {
    var isDateOpen by rememberSaveable { mutableStateOf(false) }
    var isTimeOpen by rememberSaveable { mutableStateOf(false) }
    val hour12 = LocalHour12.current
    // At large text the buttons drop under the label instead of squeezing it.
    FlowRow(Modifier.fillMaxWidth(), Arrangement.End, itemVerticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).padding(end = 8.dp), style = ui(16))
        val day = value.text("EEE, MMM d, yyyy")
        TextButton({ isDateOpen = true }, Modifier.semantics { contentDescription = "$label on $day" }) { Text(day, style = ui(16), maxLines = 1) }
        if (hasClock) TextButton({ isTimeOpen = true }, Modifier.semantics { contentDescription = "$label at ${value.clock(hour12)}" }) { Text(value.clock(hour12), style = ui(16), maxLines = 1) }
    }
    if (isDateOpen) WeekStartLocale {
        val state = rememberDatePickerState(value.toLocalDate().atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
        DatePickerDialog(
            { isDateOpen = false },
            confirmButton = {
                TextButton({
                    isDateOpen = false
                    state.selectedDateMillis?.let { change(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().atTime(value.toLocalTime())) }
                }) { Text("OK") }
            },
            dismissButton = { TextButton({ isDateOpen = false }) { Text("Cancel") } },
        ) { DatePicker(state, Modifier.verticalScroll(rememberScrollState())) }
    }
    if (isTimeOpen) {
        val state = rememberTimePickerState(value.hour, value.minute, is24Hour = !hour12)
        AlertDialog(
            { isTimeOpen = false }, containerColor = LocalTheme.current.elevated,
            text = { TimePicker(state, colors = TimePickerDefaults.colors(clockDialColor = LocalTheme.current.surface)) },
            confirmButton = { TextButton({ isTimeOpen = false; change(value.toLocalDate().atTime(state.hour, state.minute)) }) { Text("OK") } },
            dismissButton = { TextButton({ isTimeOpen = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun BufferCard(buffers: Buffers, isTravelAuto: Boolean, change: (Buffers) -> Unit) = Card("Time around it") {
    Stepper("Prep", buffers.prepMin) { change(buffers.copy(prepMin = it)) }
    if (isTravelAuto) ValueRow("Travel", "Automatic") else Stepper("Travel", buffers.travelMin) { change(buffers.copy(travelMin = it)) }
    Stepper("Recovery", buffers.recoveryMin) { change(buffers.copy(recoveryMin = it)) }
}

@Composable
private fun TravelCard(draft: ItemDraft, store: CalendarStore, isOn: Boolean, change: (TravelPlan?) -> Unit) = Card {
    val settings = store.travel.settings
    Switching("Automatic travel time", isOn, Modifier.testTag("editor-travel"), settings.enabled) { change(if (it) TravelPlan(settings.defaultMode) else null) }
    val plan = draft.travel
    if (plan != null && isOn) {
        Choice("Travel by", TravelMode.entries.map { it to it.label }, plan.mode) { change(plan.copy(mode = it)) }
        val place = TravelOrigin.Custom("")
        val places = listOf(TravelOrigin.Auto to "The event before, or home", TravelOrigin.Home to "Home", TravelOrigin.Work to "Work", place to "Another place")
        Choice("Starting from", places, if (plan.origin is TravelOrigin.Custom) place else plan.origin) { change(plan.copy(origin = it)) }
        if (plan.origin is TravelOrigin.Custom) {
            Field(plan.origin.address, "Starting address", Modifier.testTag("editor-travel-from")) { change(plan.copy(origin = TravelOrigin.Custom(it))) }
        }
    }
    Note(travelNote(draft, store))
}

private fun travelNote(draft: ItemDraft, store: CalendarStore): String {
    if (!store.travel.settings.enabled) return "Turn on automatic travel time in Settings to use it here."
    val plan = draft.travel ?: return "Works out when to leave. Only you see it."
    if (draft.item.location.isBlank()) return "Add a location to this event to estimate travel."
    if (draft.isTravelAsOpened) {
        if (draft.item.travelKey in store.noOrigin) return when (plan.origin) {
            TravelOrigin.Work -> "Add a work address in Settings to plan travel from work."
            is TravelOrigin.Custom -> "Add a starting address to plan this trip."
            else -> "Add a home address in Settings to plan travel from home."
        }
        plan.estimate?.let { return "About ${durationText(it.minutes)} ${plan.mode.phrase} · ${it.originLabel} · demo estimate" }
    }
    return "Worked out when you save. Times are demo estimates until live maps arrive."
}

@Composable
private fun Stepper(name: String, minutes: Int, change: (Int) -> Unit) {
    val theme = LocalTheme.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f), style = ui(16))
        Text(if (minutes == 0) "None" else durationText(minutes), style = ui(16, color = theme.textSecondary))
        TextButton({ change((minutes - 5).coerceAtLeast(0)) }, Modifier.semantics { contentDescription = "Less ${name.lowercase()}" }, enabled = minutes > 0) { Text("−", style = ui(22)) }
        TextButton({ change((minutes + 5).coerceAtMost(720)) }, Modifier.semantics { contentDescription = "More ${name.lowercase()}" }, enabled = minutes < 720) { Text("+", style = ui(22)) }
    }
}

@Composable
private fun ChecklistCard(steps: List<ChecklistItem>, change: (List<ChecklistItem>) -> Unit) = Card("Checklist") {
    var newStep by rememberSaveable { mutableStateOf("") }
    for (step in steps) {
        fun replace(next: ChecklistItem) = change(steps.map { if (it.id == step.id) next else it })
        Row(verticalAlignment = Alignment.CenterVertically) {
            DoneButton(step.done, step.label) { replace(step.copy(done = !step.done)) }
            Field(step.label, "Step", Modifier.weight(1f), decoration = TextDecoration.LineThrough.takeIf { step.done }) { replace(step.copy(label = it)) }
            IconButton({ change(steps - step) }) { Icon(Icons.Default.Close, "Remove ${step.label}", tint = LocalTheme.current.textTertiary) }
        }
    }
    Field(
        newStep, "Add a step", options = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        actions = KeyboardActions {
            if (newStep.isNotBlank()) change(steps + ChecklistItem(Engine.newId("step"), newStep.trim()))
            newStep = ""
        },
    ) { newStep = it }
}

@Composable
private fun DeleteCard(draft: ItemDraft, store: CalendarStore, screens: Screens, finish: (Boolean) -> Unit) = Card {
    val theme = LocalTheme.current
    var isAsking by rememberSaveable { mutableStateOf(false) }
    // Not saved across a turn: the template is made from the form again when asked for.
    var saving by remember { mutableStateOf<ItemTemplate?>(null) }
    var isCopying by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    TextButton({ store.duplicate(draft.build())?.let(screens::open) }, Modifier.testTag("editor-duplicate"), contentPadding = PaddingValues()) {
        Text("Duplicate", style = ui(16, 500, theme.goldText))
    }
    TextButton({ isCopying = true }, Modifier.testTag("editor-duplicate-to"), contentPadding = PaddingValues()) {
        Text("Duplicate to…", style = ui(16, 500, theme.goldText))
    }
    if (isCopying) DuplicateToDialog(draft, store) { isCopying = false }
    TextButton(
        { store.export(item = draft.item.recurrenceMasterId ?: draft.item.id)?.let { share(context, it) } }, Modifier.testTag("editor-share"), contentPadding = PaddingValues(),
    ) { Text("Share as .ics", style = ui(16, 500, theme.goldText)) }
    if (!draft.item.isOutside) {
        TextButton({ saving = store.templateFrom(draft.build()) }, Modifier.testTag("editor-template"), contentPadding = PaddingValues()) {
            Text("Save as template…", style = ui(16, 500, theme.goldText))
        }
    }
    saving?.let { SaveTemplateDialog(it, store) { saving = null } }
    draft.item.recurrenceMasterId?.let(store::stored)?.let { series ->
        TextButton({ screens.edit(series, store) }, contentPadding = PaddingValues()) { Text("Edit the whole series", style = ui(16, 500, theme.goldText)) }
    }
    TextButton(
        { if (draft.isOccurrence || draft.item.rrule != null) isAsking = true else finish(store.remove(draft.item)) }, Modifier.testTag("editor-delete"), contentPadding = PaddingValues(),
    ) { Text("Delete", style = ui(16, 500, theme.coralText)) }
    if (isAsking) {
        AlertDialog(
            { isAsking = false }, containerColor = theme.elevated,
            title = { Text("Delete repeating item?", style = ui(20, 600)) },
            confirmButton = {
                Column(horizontalAlignment = Alignment.End) {
                    if (draft.isOccurrence) TextButton({ isAsking = false; finish(store.remove(draft.original)) }) { Text("Delete this one only", color = theme.coralText) }
                    if (draft.isOccurrence && draft.original.rrule != null) {
                        TextButton({ isAsking = false; finish(store.removeFollowing(draft.original)) }) { Text("Delete this and following", color = theme.coralText) }
                    }
                    TextButton({ isAsking = false; finish(store.removeSeries(draft.item)) }) { Text("Delete the whole series", color = theme.coralText) }
                    TextButton({ isAsking = false }) { Text("Cancel") }
                }
            },
        )
    }
}
