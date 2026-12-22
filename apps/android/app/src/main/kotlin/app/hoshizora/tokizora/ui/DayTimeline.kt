package app.hoshizora.tokizora.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.LightBand
import app.hoshizora.tokizora.core.LayoutSpan
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.QuietHours
import app.hoshizora.tokizora.core.SeriesScope
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TimedItem
import app.hoshizora.tokizora.core.awayText
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.clockOfMinute
import app.hoshizora.tokizora.core.hourLabel
import app.hoshizora.tokizora.core.isHoliday
import app.hoshizora.tokizora.core.durationText
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.minuteOfDay
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.toInstant
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Minutes to dp, with the quiet hours folded into one seam. Mirrors minuteToGridY / gridYToMinute in
 * apps/web/src/utils/dates.ts; event positions come from the engine itself.
 */
data class GridScale(val quiet: QuietHours, val hour: Double) {
    fun y(minute: Int): Double {
        val m = minute.coerceIn(0, 1440).toDouble()
        val (from, to) = quiet.startMin.toDouble() to quiet.endMin.toDouble()
        if (!quiet.collapsed || m <= from) return m / 60 * hour
        if (m <= to) return from / 60 * hour + if (to > from) (m - from) / (to - from) * quiet.seamPx else 0.0
        return from / 60 * hour + quiet.seamPx + (m - to) / 60 * hour
    }

    fun minute(y: Double, snap: Int = 30) = (exact(y).toInt() / snap * snap).coerceIn(0, 1440 - snap)

    private fun exact(y: Double): Double {
        val top = quiet.startMin / 60.0 * hour
        return when {
            !quiet.collapsed || y <= top -> y / hour * 60
            y <= top + quiet.seamPx -> quiet.endMin.toDouble()
            else -> quiet.endMin + (y - top - quiet.seamPx) / hour * 60
        }.coerceIn(0.0, 1440.0)
    }

    /**
     * Minutes between two grid positions, in whole quarter hours and either direction. Folded quiet
     * hours are a wall. Mirrors dragSpan in apps/web/src/utils/dates.ts.
     */
    fun span(anchorY: Double, currentY: Double): IntRange {
        val (anchor, current) = exact(anchorY) to exact(currentY)
        val isAfterFold = quiet.collapsed && anchor >= quiet.startMin
        val low = if (isAfterFold) quiet.endMin else 0
        val high = if (quiet.collapsed && !isAfterFold) quiet.startMin else 1440
        val from = minOf(anchor, current).coerceIn(low.toDouble(), high.toDouble())
        val to = maxOf(anchor, current).coerceIn(low.toDouble(), high.toDouble())
        val start = minOf(floor(from / STEP).toInt() * STEP, high - STEP)
        return start..maxOf(ceil(to / STEP).toInt() * STEP, start + STEP)
    }

    /**
     * Where a dragged event would land, starting near `y`. Closer than 8 minutes to where it was, it
     * keeps its exact time. Mirrors dragMove in apps/web/src/utils/eventDrag.ts.
     */
    fun move(timed: TimedItem, y: Double): Landing {
        val isBeforeFold = quiet.collapsed && timed.startMin < quiet.startMin
        val low = if (quiet.collapsed && !isBeforeFold) quiet.endMin else 0
        val high = (if (isBeforeFold) quiet.startMin else 1440) - STEP
        val start = snap(exact(y).coerceIn(low.toDouble(), high.toDouble()), timed.startMin)
        return Landing(timed, start, timed.endMin + start - timed.startMin)
    }

    /** Mirrors dragResize in apps/web/src/utils/eventDrag.ts. */
    fun resize(timed: TimedItem, y: Double): Landing {
        val high = if (quiet.collapsed && timed.endMin <= quiet.startMin) quiet.startMin else 1440
        return Landing(timed, timed.startMin, snap(exact(y), timed.endMin).coerceIn(minOf(timed.startMin + STEP, high), high))
    }

    private fun snap(raw: Double, original: Int) = if (abs(raw - original) < 8) original else (raw / STEP).roundToInt() * STEP

    /** A finger that held still has chosen only a start: one hour, as a tap gives. */
    fun holdSpan(y: Double) = span(y, y).first.let { it..minOf(it + 60, 1440) }

    fun hides(hour: Int) = quiet.collapsed && hour * 60 in quiet.startMin until quiet.endMin

    /** Entirely inside the folded hours: counted on the seam ("1 early") instead of drawn at a wrong time. */
    fun folds(timed: TimedItem) = quiet.collapsed && timed.startMin >= quiet.startMin && timed.endMin <= quiet.endMin
}

/** Where a dragged event would land, `days` columns away. `end` passes 1440 when it runs past midnight. */
data class Landing(val timed: TimedItem, val start: Int, val end: Int, val days: Int = 0) {
    val minutes get() = start - timed.startMin
    val lengthDelta get() = end - start - (timed.endMin - timed.startMin)
    val isUnchanged get() = minutes == 0 && lengthDelta == 0 && days == 0
    fun label(hour12: Boolean) = "${clockOfMinute(start, hour12)}–${clockOfMinute(if (end > 1440) end - 1440 else end, hour12)}"
}

/** An event being dragged out of the day `from`. */
private data class DayDrag(val from: LocalDate, val landing: Landing) {
    val to: LocalDate get() = from.plusDays(landing.days.toLong())
}

/** False when the card is cut at midnight: its lower edge is not where the event ends. */
private val TimedItem.endsHere: Boolean
    get() {
        val length = when (val time = item.timeMode) {
            is TimeMode.FixedUtc -> Duration.between(time.startUtc.toInstant(), time.endUtc.toInstant())
            is TimeMode.FloatingLocal -> Duration.between(LocalDateTime.parse(time.startLocal), LocalDateTime.parse(time.endLocal))
            else -> return false
        }
        return endMin < 1440 || length.toMinutes() <= endMin - startMin
    }

private const val STEP = 15

/** Space above midnight, so the first hour label is not cut in half. */
private val TOP = 10.dp

/** Dragging this close to the top or bottom scrolls the day. */
private val EDGE = 56.dp

/** Space below midnight, so the + button never covers the last event. */
private val BOTTOM = 88.dp

/** Sizes of an hour grid at the phone's text size: `gutter` holds the hour labels, `gap` follows them, `edge` is left free at the right. */
@Immutable
class GridMetrics(val hour: Double, val seam: Double, val gutter: Dp, val gap: Dp, val edge: Dp) {
    companion object {
        /** One day: room for the full `12:45 PM` of the current time. */
        @Composable
        fun day(): GridMetrics {
            val scaled = LocalDensity.current.fontScale.coerceAtLeast(1f)
            return GridMetrics(64.0 * scaled, 36.0 * scaled, (if (LocalHour12.current) 76.dp else 56.dp) * scaled, 10.dp, 12.dp)
        }

        /** Several days side by side: the labels are all that gets room beyond the columns. */
        @Composable
        fun week(): GridMetrics {
            val scaled = LocalDensity.current.fontScale.coerceAtLeast(1f)
            return GridMetrics(64.0 * scaled, 36.0 * scaled, 42.dp * scaled, 6.dp, 4.dp)
        }
    }
}

/** Where a day or a week opens: an hour before now, else before the first event, else 09:00. */
internal fun openingMinute(scale: GridScale, now: Int?, days: List<ProjectedDay>): Int {
    val first = now ?: days.flatMap { it.timedItems }.minOfOrNull { it.startMin } ?: (9 * 60)
    return if (scale.hides((first - 60) / 60)) scale.quiet.startMin else maxOf(first - 60, 0)
}

@Composable
fun DayTimeline(day: LocalDate, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val metrics = GridMetrics.day()
    val projected = store.day(day, metrics.hour, metrics.seam)
    if (projected == null) {
        Text("This day can’t be shown.", Modifier.padding(32.dp).fillMaxWidth(), style = ui(15, color = theme.textSecondary), textAlign = TextAlign.Center)
        return
    }
    val scroll = rememberSaveable(day, saver = ScrollState.Saver) { ScrollState(0) }
    var isPlaced by rememberSaveable(day) { mutableStateOf(false) }
    val density = LocalDensity.current
    val zone = store.settings.viewZone
    LaunchedEffect(day) {
        if (isPlaced) return@LaunchedEffect
        val scale = GridScale(projected.quietHours, metrics.hour)
        val minute = openingMinute(scale, if (day == store.today) nowMinute(zone) else null, listOf(projected))
        scroll.scrollTo(with(density) { scale.y(minute).dp.roundToPx() })
        isPlaced = true
    }
    Column(Modifier.fillMaxSize().imePadding()) {
        Banners(projected, store.today, store.settings.viewZone) { screens.show(it, store) }
        DayNoteStrip(projected, store, screens)
        Timeline(listOf(projected), metrics, store, screens, scroll, Modifier.weight(1f))
    }
}

/**
 * The part of a day or a week that scrolls: the hour labels at the left, one column per day, and the
 * folded quiet hours as one seam across all of them.
 */
@Composable
fun Timeline(days: List<ProjectedDay>, metrics: GridMetrics, store: CalendarStore, screens: Screens, scroll: ScrollState, modifier: Modifier = Modifier) {
    val quiet = days.first().quietHours
    val scale = GridScale(quiet, metrics.hour)
    val zone = store.settings.viewZone
    val minute = minuteNow(zone)
    var picked by remember { mutableStateOf<Pair<String, IntRange>?>(null) }
    var drag by remember { mutableStateOf<DayDrag?>(null) }
    val todayText = store.today.toString()
    val now = if (days.any { it.date == todayText }) minute else null
    val backdrop = store.skyBackdrop(LocalDate.parse(days.first().date))
    Box(modifier) {
        Box(Modifier.fillMaxSize().verticalScroll(scroll)) {
            Row(
                Modifier.fillMaxWidth().height(quiet.totalGridPx.dp + TOP + BOTTOM).then(
                    if (backdrop == null) Modifier else Modifier.drawBehind { drawRect(backdrop.brush({ (TOP + scale.y(it).dp).toPx() }, size.height)) },
                ),
            ) {
                HourGutter(scale, metrics, now, backdrop, Modifier.width(metrics.gutter).fillMaxHeight())
                val line = LocalTheme.current.gridLine
                for ((i, day) in days.withIndex()) {
                    DayColumn(
                        day, scale, scroll, if (day.date == todayText) minute else null, store, screens, if (i == days.lastIndex) metrics.edge else 0.dp, backdrop,
                        picked?.takeIf { it.first == day.date }?.second, { picked = it?.let { range -> day.date to range } },
                        drag, { drag = it }, -i..days.lastIndex - i,
                        // Side by side, a hairline tells the days apart.
                        Modifier.weight(1f).fillMaxHeight().then(if (days.size == 1) Modifier else Modifier.drawBehind { drawRect(line, size = Size(1.dp.toPx(), size.height)) }),
                    )
                }
            }
            if (quiet.collapsed) {
                val early = days.sumOf { it.quietHours.hiddenItemCount }
                Seam(quiet, early, Modifier.offset(y = TOP + scale.y(quiet.startMin).dp).padding(start = metrics.gutter, end = metrics.edge)) {
                    store.settings.quietHoursCollapsed = false
                }
            }
        }
        if (days.size == 1 && days.first().timedItems.isEmpty() && picked == null) EmptyDay(Modifier.align(Alignment.Center))
    }
}

/**
 * One day's hour lines, events, the time being chosen or dragged, and the current time. An event can be
 * dragged as many days away as `reach` says, and its landing place shows in the column it would land in.
 */
@Composable
private fun DayColumn(
    projected: ProjectedDay, scale: GridScale, scroll: ScrollState, now: Int?, store: CalendarStore, screens: Screens, edge: Dp, backdrop: SkyBackdrop?,
    picked: IntRange?, pick: (IntRange?) -> Unit, dragging: DayDrag?, drag: (DayDrag?) -> Unit, reach: IntRange, modifier: Modifier,
) {
    val day = LocalDate.parse(projected.date)
    val hour12 = LocalHour12.current
    var dropped by remember { mutableStateOf<Pair<CalendarItem, CalendarItem>?>(null) }

    fun drop(drop: Landing) {
        if (drop.isUnchanged) return screens.edit(drop.timed.item, store)
        val base = store.stored(drop.timed.item.id) ?: drop.timed.item
        val item = store.adjusted(base, drop.minutes, drop.lengthDelta, drop.days) ?: return
        if (store.series(base) == null) store.save(item) else dropped = base to item
    }
    dropped?.let { (base, item) ->
        ScopeDialog("Move repeating item?", SeriesScope.choices(base, item), { dropped = null }) { store.save(item, base, it) }
    }

    BoxWithConstraints(modifier) {
        val width = maxWidth - edge
        val column = maxWidth
        val zone = store.settings.viewZone
        val marks = remember(store.revision, store.settings.showSkyBands, store.skyCity, day, zone) { store.skyMarksOn(day) }
        HourLines(scale, scroll, marks, backdrop, pick) { minutes -> screens.open(newEvent(day, minutes, store.settings.viewZone)) }
        for (timed in projected.timedItems) {
            if (!scale.folds(timed)) {
                val left = width / timed.columnCount.coerceAtLeast(1) * timed.columnIndex
                val hold = Modifier.dragEvent(timed, scale, scroll, { x -> floor((left + x) / column).toInt().coerceIn(reach) }, { drag(it?.let { landing -> DayDrag(day, landing) }) }, ::drop)
                EventBlock(timed, width, store.settings.companion, hour12, backdrop != null, store.settings.softenRepeating, hold, isMoving = dragging?.landing?.timed?.occurrenceId == timed.occurrenceId) { screens.edit(timed.item, store) }
            }
        }
        dragging?.takeIf { it.to == day }?.landing?.let {
            Picked(scale, it.start..minOf(it.end, 1440), Modifier.padding(end = edge), it.label(hour12), it.timed.item.shownTitle, "landing-time")
        }
        picked?.let { Picked(scale, it, Modifier.padding(end = edge)) }
        if (now != null) NowLine(scale, now, backdrop?.gold(now) ?: LocalTheme.current.gold, backdrop?.gold(now) ?: LocalTheme.current.goldText)
    }
}

private fun newEvent(day: LocalDate, minutes: IntRange, zone: ZoneId): ItemDraft {
    fun at(minute: Int) = day.atStartOfDay().plusMinutes(minute.toLong()).atZone(zone).toInstant()
    val start = at(minutes.first)
    // When the clocks go forward, both ends can fall on the same moment.
    val end = at(minutes.last).takeIf { it > start } ?: start.plusSeconds(60L * (minutes.last - minutes.first))
    val time = TimeMode.FixedUtc(start.toString(), end.toString())
    return ItemDraft.of(CalendarItem(Engine.newId(), timeMode = time), isNew = true, zone = zone)
}

@Composable
private fun EmptyDay(modifier: Modifier) {
    val theme = LocalTheme.current
    Column(modifier.background(theme.sky.copy(alpha = 0.85f), RoundedCornerShape(20.dp)).padding(20.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Text("Room to breathe", style = editorial(30, theme.textPrimary))
        Text("Tap a time or hold and drag to add something.", style = ui(14, color = theme.textSecondary), textAlign = TextAlign.Center)
    }
}

@Composable
private fun Banners(day: ProjectedDay, today: LocalDate, zone: ZoneId, open: (CalendarItem) -> Unit) {
    if (day.contextRibbons.isEmpty() && day.allDayItems.isEmpty()) return
    val theme = LocalTheme.current
    val isOpen = AllDayDrawers.isOpen(day.date)
    val (shown, hidden) = allDaySplit(day.allDayItems, isOpen)
    val items = day.contextRibbons + shown
    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp)) {
        for (item in items) {
            val isContext = item.kind == ItemKind.Context
            val away = item.awayText(today, zone)
            Box(
                Modifier.fillMaxWidth().heightIn(min = 40.dp).clip(RoundedCornerShape(10.dp))
                    .looked(bannerLook(item.isTentative), if (isContext) theme.gold else theme.accent(item), 10)
                    .copiesStrip(item.copies).clickable { open(item) }.spokenAs(listOf(item.shownTitle, "tentative".takeIf { item.isTentative }, away, item.notes.takeIf { item.isHoliday }, "all day", copiesNote(item.copies)?.replaceFirstChar { it.lowercase() }).filter { !it.isNullOrBlank() }.joinToString(", "))
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                Alignment.CenterStart,
            ) {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            (if (isContext) "✦ " else "") + item.markedTitle, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis,
                            style = ui(14, 500, if (isContext) theme.goldText else theme.textPrimary),
                        )
                        if (away != null) Text(" · $away", maxLines = 1, style = ui(13, color = theme.textSecondary))
                    }
                    // A holiday also has its Japanese name.
                    if (item.isHoliday && item.notes.isNotBlank()) {
                        Text(item.notes, maxLines = 1, overflow = TextOverflow.Ellipsis, style = ui(12, color = theme.textSecondary))
                    }
                }
            }
        }
        if (allDaySplit(day.allDayItems, false).second > 0) {
            Text(
                if (isOpen) "Show less" else "+$hidden more", Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { AllDayDrawers.toggle(day.date) }
                    .testTag("all-day-more").padding(horizontal = 12.dp, vertical = 12.dp),
                style = ui(13, 500, theme.goldText), maxLines = 1,
            )
        }
    }
    HorizontalDivider(color = theme.border)
}

/**
 * Holding, then dragging. Heights are in the whole day, not just the part in view; `top` is where the
 * touched element starts in it. `x` is in the touched element. Near the top or bottom edge the day scrolls along.
 */
private suspend fun PointerInputScope.detectHoldAndDrag(
    scroll: ScrollState, scope: CoroutineScope, top: () -> Float,
    change: (anchor: Float, y: Float, x: Float, isDragged: Boolean) -> Unit, end: (isDone: Boolean) -> Unit,
) {
    var anchor = 0f
    var finger = 0f // in the visible part, which moves over the day while scrolling
    var anchorX = 0f
    var x = 0f
    var isDragged = false
    var edge: Job? = null
    fun update() {
        val y = finger + scroll.value
        isDragged = isDragged || maxOf(abs(y - anchor), abs(x - anchorX)) > viewConfiguration.touchSlop
        change(anchor, y, x, isDragged)
    }
    // How far into an edge, -1 to 1.
    fun depth(): Float {
        val zone = EDGE.toPx()
        return ((minOf(0f, finger - zone) + maxOf(0f, finger - scroll.viewportSize + zone)) / zone).coerceIn(-1f, 1f)
    }
    fun finish(isDone: Boolean) {
        edge?.cancel()
        end(isDone)
    }
    detectDragGesturesAfterLongPress(
        onDragStart = {
            anchor = it.y + top()
            anchorX = it.x
            x = it.x
            finger = anchor - scroll.value
            isDragged = false
            update()
        },
        onDrag = { change, _ ->
            finger = change.position.y + top() - scroll.value
            x = change.position.x
            update()
            if (isDragged && depth() != 0f && edge?.isActive != true) {
                edge = scope.launch {
                    while (depth() != 0f) {
                        withFrameNanos { }
                        if (scroll.scrollBy(depth() * 5.dp.toPx()) != 0f) update()
                    }
                }
            }
        },
        onDragCancel = { finish(false) },
        onDragEnd = { finish(true) },
    )
}

/** The hour labels, and the current time where it falls between two of them. */
@Composable
private fun HourGutter(scale: GridScale, metrics: GridMetrics, now: Int?, backdrop: SkyBackdrop?, modifier: Modifier) {
    val theme = LocalTheme.current
    val measurer = rememberTextMeasurer(cacheSize = 24)
    val label = ui(12, color = theme.textTertiary)
    val hour12 = LocalHour12.current
    Canvas(modifier.clearAndSetSemantics { }) {
        val right = metrics.gutter.toPx() - metrics.gap.toPx()
        for (h in 0 until 24) {
            // The current time is written there instead.
            if (scale.hides(h) || now != null && abs(scale.y(h * 60) - scale.y(now)) < 14 * fontScale) continue
            val text = measurer.measure(hourLabel(h, hour12), if (backdrop == null) label else label.copy(color = backdrop.ink(h * 60)))
            drawText(text, topLeft = Offset(right - text.size.width, (TOP + scale.y(h * 60).dp).toPx() - text.size.height / 2f))
        }
        if (now != null) {
            // Without AM and PM when the whole of it would not fit between two days.
            val gold = backdrop?.gold(now) ?: theme.goldText
            var clock = measurer.measure(clockOfMinute(now, hour12), ui(12, 600, gold), maxLines = 1, softWrap = false)
            if (clock.size.width > right) clock = measurer.measure(clockOfMinute(now, hour12).substringBefore(' '), ui(12, 600, gold), maxLines = 1, softWrap = false)
            val top = (TOP + scale.y(now).dp).toPx() - clock.size.height / 2f
            val left = maxOf(right - clock.size.width, 0f)
            drawRect(backdrop?.canvas(now) ?: theme.sky, Offset(left - 3.dp.toPx(), top), Size(clock.size.width + 6.dp.toPx(), clock.size.height.toFloat()))
            drawText(clock, topLeft = Offset(left, top))
        }
    }
}

@Composable
private fun HourLines(scale: GridScale, scroll: ScrollState, marks: List<SkyMark>, backdrop: SkyBackdrop?, pick: (IntRange?) -> Unit, add: (IntRange) -> Unit) {
    val theme = LocalTheme.current
    val current by rememberUpdatedState(scale)
    val choose by rememberUpdatedState(add)
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    Canvas(
        // The drag comes last, so it is asked first and a hold does not also count as a tap.
        Modifier.fillMaxSize().clearAndSetSemantics { testTag = "hour-grid" }.pointerInput(Unit) {
            detectTapGestures {
                if (it.y.toDp() >= TOP) choose(current.minute((it.y.toDp() - TOP).value.toDouble()).let { start -> start..minOf(start + 60, 1440) })
            }
        }.pointerInput(Unit) {
            fun gridY(y: Float) = (y.toDp() - TOP).value.toDouble()
            var picked: IntRange? = null
            detectHoldAndDrag(
                scroll, scope, top = { 0f },
                change = { anchor, y, _, isDragged ->
                    val next = if (isDragged) current.span(gridY(anchor), gridY(y)) else current.holdSpan(gridY(anchor))
                    if (next != picked) haptics.performHapticFeedback(if (picked == null) HapticFeedbackType.LongPress else HapticFeedbackType.SegmentFrequentTick)
                    picked = next
                    pick(next)
                },
                end = { isDone ->
                    val chosen = picked
                    picked = null
                    pick(null)
                    if (isDone) chosen?.let(choose)
                },
            )
        },
    ) {
        for (h in 0..24) {
            if (scale.hides(h)) continue
            drawRect(backdrop?.ink(h * 60)?.copy(alpha = 0.14f) ?: theme.gridLine, Offset(0f, (TOP + scale.y(h * 60).dp).toPx()), Size(size.width, 1.dp.toPx()))
        }
        // Silent for a screen reader: the Sky card reads the same bands.
        for (mark in marks) {
            val color = when (mark.kind) {
                LightBand.Kind.Golden -> theme.gold
                LightBand.Kind.Blue -> theme.blue
                LightBand.Kind.Astronomical -> theme.textTertiary.copy(alpha = 0.5f)
            }
            for ((from, to) in scale.unfolded(mark.from, mark.to)) {
                drawRect(color, Offset(0f, (TOP + scale.y(from).dp).toPx()), Size(2.5.dp.toPx(), ((scale.y(to) - scale.y(from)).dp).toPx()))
            }
        }
    }
}

/** Hold a card and drag to move it, also to another day; hold its lower part to change when it ends. `daysAt` says how many days away a place beside the card is. */
@Composable
private fun Modifier.dragEvent(timed: TimedItem, scale: GridScale, scroll: ScrollState, daysAt: (x: Dp) -> Int, show: (Landing?) -> Unit, drop: (Landing) -> Unit): Modifier {
    if (timed.readOnly || timed.busyOnly) return this
    val current by rememberUpdatedState(timed to scale)
    val dropped by rememberUpdatedState(drop)
    val shown by rememberUpdatedState(show)
    val away by rememberUpdatedState(daysAt)
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    return pointerInput(Unit) {
        var landing: Landing? = null
        var isResizing = false
        fun top() = (TOP + current.first.coreSpan.topPx.dp).toPx()
        detectHoldAndDrag(
            scroll, scope, ::top,
            change = { anchor, y, x, _ ->
                val (event, grid) = current
                if (landing == null) {
                    val height = size.height.toDp().value
                    isResizing = height >= 44 && (anchor - top()).toDp().value > height - minOf(24f, height / 3) && event.endsHere
                }
                val moved = (y - anchor).toDp().value
                val next = if (isResizing) grid.resize(event, grid.y(event.endMin) + moved) else grid.move(event, grid.y(event.startMin) + moved).copy(days = away(x.toDp()))
                if (next != landing) haptics.performHapticFeedback(if (landing == null) HapticFeedbackType.LongPress else HapticFeedbackType.SegmentFrequentTick)
                landing = next
                shown(next)
            },
            end = { isDone ->
                val chosen = landing
                landing = null
                shown(null)
                if (isDone) chosen?.let(dropped)
            },
        )
    }
}

/** The time being chosen for a new event, or for one being dragged. */
@Composable
private fun Picked(scale: GridScale, minutes: IntRange, modifier: Modifier, label: String? = null, title: String? = null, tag: String = "picked-time") {
    val theme = LocalTheme.current
    val hour12 = LocalHour12.current
    val (from, to) = scale.y(minutes.first) to scale.y(minutes.last)
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier.offset(y = TOP + from.dp).then(modifier).fillMaxWidth().height((to - from).dp).testTag(tag)
            .clip(shape).background(theme.surface.copy(alpha = 1f)).background(theme.gold.copy(alpha = 0.18f)).border(1.5.dp, theme.gold, shape),
    ) {
        Column(Modifier.padding(start = 10.dp, end = 10.dp, top = if (to - from >= 44) 4.dp else 0.dp)) {
            Text(
                label ?: "${clockOfMinute(minutes.first, hour12)}–${clockOfMinute(minutes.last, hour12)} · ${durationText(minutes.last - minutes.first)}",
                style = ui(13, 600, theme.goldText).copy(lineHeight = ui(15).fontSize), maxLines = 1,
            )
            if (title != null) Text(title, style = ui(13, 500, theme.textPrimary), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun Seam(quiet: QuietHours, hiddenItems: Int, modifier: Modifier, unfold: () -> Unit) {
    val theme = LocalTheme.current
    Box(
        modifier.fillMaxWidth().height((quiet.seamPx - 4).dp).clip(CircleShape).background(theme.sky)
            .border(1.dp, theme.gold.copy(alpha = 0.35f), CircleShape).clickable(onClickLabel = "Show the early hours", onClick = unfold),
        Alignment.Center,
    ) {
        val early = if (hiddenItems > 0) " · $hiddenItems early" else ""
        Text(quiet.label + early, style = ui(12, 500, theme.goldText))
    }
}

@Composable
private fun EventBlock(timed: TimedItem, width: Dp, companion: ZoneId?, hour12: Boolean, isOnSky: Boolean, isSoft: Boolean, drag: Modifier, isMoving: Boolean, open: () -> Unit) {
    val theme = LocalTheme.current
    val column = width / timed.columnCount.coerceAtLeast(1)
    fun at(span: LayoutSpan) = Modifier.offset(column * timed.columnIndex, TOP + span.topPx.dp).width(column - 3.dp)
    // On the shaded canvas the hatching gets a surface of its own, so its words keep their contrast.
    val base = if (isOnSky) theme.surface else Color.Transparent
    timed.prepWing?.let { Wing(it, "prep", theme.gold, theme.goldText, base, at(it)) }
    timed.travelWing?.let { Wing(it, if (timed.travelAuto == null) "travel" else "travel ✦ auto", theme.teal, theme.tealText, base, at(it)) }
    timed.recoveryWing?.let { Wing(it, "recovery", theme.blue, theme.blueText, base, at(it)) }
    EventCard(timed, companion, hour12, isSoft, at(timed.coreSpan).alpha(if (isMoving) 0.35f else 1f).height(maxOf(timed.coreSpan.heightPx - 2, 18.0).dp), drag, open)
}

/** Prep, travel or recovery time, hatched like a margin around the event. */
@Composable
private fun Wing(span: LayoutSpan, label: String, tint: Color, text: Color, base: Color, modifier: Modifier) {
    Box(
        modifier.height(maxOf(span.heightPx - 1, 2.0).dp).clip(RoundedCornerShape(6.dp)).background(base).background(tint.copy(alpha = 0.10f))
            .drawBehind {
                val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))
                drawRoundRect(tint.copy(alpha = 0.4f), cornerRadius = CornerRadius(6.dp.toPx()), style = Stroke(1.dp.toPx(), pathEffect = dash))
            }
            .clearAndSetSemantics { }.padding(horizontal = 8.dp),
        Alignment.CenterStart,
    ) {
        if (span.heightPx >= 14) Text("${span.durationMin}m $label", style = ui(11, 500, text), maxLines = 1)
    }
}

@Composable
private fun EventCard(timed: TimedItem, companion: ZoneId?, hour12: Boolean, isSoft: Boolean, modifier: Modifier, drag: Modifier, open: () -> Unit) {
    val theme = LocalTheme.current
    val accent = theme.accent(timed)
    val item = timed.item
    val height = timed.coreSpan.heightPx
    val hasGrip = height >= 46 && !timed.readOnly && !timed.busyOnly && timed.endsHere
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val shape = RoundedCornerShape(8.dp)
    val title = if (timed.busyOnly) "Busy" else item.markedTitle
    val look = cardLook(theme.isDark, item.isTentative, isSoft && (item.repeats || timed.isRecurring))
    val place = item.location.takeIf { it.isNotEmpty() && !timed.busyOnly }
    val spoken = listOfNotNull(
        title, timed.zoneLabel ?: "${timed.startLabel} to ${timed.endLabel}",
        timed.travelWing?.let { "${it.durationMin} minutes travel before" },
        place, "tentative".takeIf { item.isTentative }, "overlaps another event".takeIf { timed.hasCoreConflict }, "done".takeIf { item.isCompleted }, copiesNote(item.copies)?.replaceFirstChar { it.lowercase() },
    ).joinToString(", ")
    Row(
        modifier.alpha(if (item.isCompleted) 0.6f else 1f).clip(shape).background(theme.surface)
            .looked(look, accent)
            .then(if (timed.hasCoreConflict) Modifier.border(1.5.dp, theme.coral, shape) else Modifier)
            .copiesStrip(item.copies)
            // The drag comes last, so it is asked first and a hold does not also count as a tap.
            .clickable(enabled = !timed.busyOnly, onClick = open).then(drag)
            .drawWithContent {
                drawContent()
                if (!hasGrip) return@drawWithContent
                val grip = Size(22.dp.toPx(), 2.dp.toPx())
                drawRoundRect(theme.textTertiary.copy(alpha = 0.7f), Offset((size.width - grip.width) / 2, size.height - 5.dp.toPx()), grip, CornerRadius(grip.height))
            }
            .clearAndSetSemantics {
                contentDescription = spoken
                testTag = "event-card"
                if (!timed.busyOnly) {
                    role = Role.Button
                    onClick { open(); true }
                }
            },
        verticalAlignment = if (height >= 30 * scale) Alignment.Top else Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(4.dp).height(height.dp).background(accent.copy(alpha = look.edge)))
        Column(Modifier.padding(start = 7.dp, end = 6.dp, top = if (height >= 30 * scale) 5.dp else 0.dp)) {
            Text(
                title, style = ui(14, 600, theme.textPrimary).copy(lineHeight = ui(17).fontSize), maxLines = if (height >= 60 * scale) 2 else 1, overflow = TextOverflow.Ellipsis,
                textDecoration = TextDecoration.LineThrough.takeIf { item.isCompleted },
            )
            if (height >= 40 * scale) {
                // Only whole: in a narrow column a cut-off time says nothing, and the title keeps the room.
                var fits by remember { mutableStateOf(true) }
                Text(
                    times(timed, companion, hour12), Modifier.alpha(if (fits) 1f else 0f), style = ui(12, color = theme.textSecondary),
                    maxLines = 1, softWrap = false, onTextLayout = { fits = !it.didOverflowWidth },
                )
            }
            if (height >= 76 * scale && place != null) {
                Text(place, style = ui(12, color = theme.textTertiary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

private fun times(timed: TimedItem, companion: ZoneId?, hour12: Boolean): String {
    // A journey between zones says both clocks instead.
    timed.zoneLabel?.let { return it }
    val own = "${timed.startLabel}–${timed.endLabel}"
    val fixed = timed.item.timeMode as? TimeMode.FixedUtc
    // Side by side there is only room for the event's own time.
    if (timed.columnCount > 1 || companion == null || fixed == null) return own
    return "$own · ${fixed.startUtc.toInstant().local(companion).clock(hour12)} ${companion.city}"
}

/** The minute of the day it is now in `zone`; changes by itself on the minute. */
@Composable
private fun minuteNow(zone: ZoneId): Int {
    var now by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = Instant.now()
            delay(60_000 - now.toEpochMilli() % 60_000)
        }
    }
    return now.local(zone).minuteOfDay
}

internal fun nowMinute(zone: ZoneId) = Instant.now().local(zone).minuteOfDay

/** Celestial gold horizon at the current time; its clock is in the hour gutter. */
@Composable
private fun NowLine(scale: GridScale, now: Int, line: Color, star: Color) {
    Row(
        Modifier.offset(y = TOP + scale.y(now).dp - 10.dp).height(20.dp).fillMaxWidth().clearAndSetSemantics { },
        Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
    ) {
        Text("✦", style = ui(10, color = star))
        Spacer(Modifier.weight(1f).height(1.5.dp).background(line))
    }
}
