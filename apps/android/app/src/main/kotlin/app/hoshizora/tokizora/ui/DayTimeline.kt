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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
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
import app.hoshizora.tokizora.core.LayoutSpan
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.QuietHours
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TimedItem
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.clock
import app.hoshizora.tokizora.core.durationText
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.minuteOfDay
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.toInstant
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.ItemDraft
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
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

    /** A finger that held still has chosen only a start: one hour, as a tap gives. */
    fun holdSpan(y: Double) = span(y, y).first.let { it..minOf(it + 60, 1440) }

    fun hides(hour: Int) = quiet.collapsed && hour * 60 in quiet.startMin until quiet.endMin

    /** Entirely inside the folded hours: counted on the seam ("1 early") instead of drawn at a wrong time. */
    fun folds(timed: TimedItem) = quiet.collapsed && timed.startMin >= quiet.startMin && timed.endMin <= quiet.endMin
}

private const val STEP = 15

/** Space above midnight, so the first hour label is not cut in half. */
private val TOP = 10.dp

/** Dragging this close to the top or bottom scrolls the day. */
private val EDGE = 56.dp

/** Space below midnight, so the + button never covers the last event. */
private val BOTTOM = 88.dp

@Composable
fun DayTimeline(day: LocalDate, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val scaled = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val (hour, seam, gutter) = Triple(64.0 * scaled, 36.0 * scaled, 56.dp * scaled)
    val projected = store.day(day, hour, seam)
    if (projected == null) {
        Text("This day can’t be shown.", Modifier.padding(32.dp).fillMaxWidth(), style = ui(15, color = theme.textSecondary), textAlign = TextAlign.Center)
        return
    }
    val scale = GridScale(projected.quietHours, hour)
    val now = if (day == store.today) minuteNow(store.settings.viewZone) else null
    val scroll = rememberSaveable(day, saver = ScrollState.Saver) { ScrollState(0) }
    var picked by remember { mutableStateOf<IntRange?>(null) }
    var isPlaced by rememberSaveable(day) { mutableStateOf(false) }
    val density = LocalDensity.current
    LaunchedEffect(day) {
        if (isPlaced) return@LaunchedEffect
        val first = now ?: projected.timedItems.minOfOrNull { it.startMin } ?: (9 * 60)
        val minute = if (scale.hides((first - 60) / 60)) scale.quiet.startMin else first - 60
        scroll.scrollTo(with(density) { scale.y(minute).dp.roundToPx() })
        isPlaced = true
    }

    Column(Modifier.fillMaxSize()) {
        Banners(projected) { screens.edit(it, store) }
        Box(Modifier.weight(1f)) {
            BoxWithConstraints(Modifier.fillMaxSize().verticalScroll(scroll)) {
                val width = maxWidth - gutter - 12.dp
                Box(Modifier.fillMaxWidth().height(projected.quietHours.totalGridPx.dp + TOP + BOTTOM)) {
                    HourGrid(scale, gutter, now, scroll, { picked = it }) { minutes -> screens.open(newEvent(day, minutes, store.settings.viewZone)) }
                    for (timed in projected.timedItems) {
                        if (!scale.folds(timed)) EventBlock(timed, gutter, width, store.settings.companion) { screens.edit(timed.item, store) }
                    }
                    picked?.let { Picked(scale, it, Modifier.padding(start = gutter, end = 12.dp)) }
                    if (now != null) NowLine(scale, now)
                    if (projected.quietHours.collapsed) {
                        Seam(projected.quietHours, Modifier.offset(y = TOP + scale.y(projected.quietHours.startMin).dp).padding(start = gutter, end = 12.dp)) {
                            store.settings.quietHoursCollapsed = false
                        }
                    }
                }
            }
            if (projected.timedItems.isEmpty() && picked == null) EmptyDay(Modifier.align(Alignment.Center))
        }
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
private fun Banners(day: ProjectedDay, open: (CalendarItem) -> Unit) {
    val items = day.contextRibbons + day.allDayItems
    if (items.isEmpty()) return
    val theme = LocalTheme.current
    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(4.dp)) {
        for (item in items) {
            val isContext = item.kind == ItemKind.Context
            Box(
                Modifier.fillMaxWidth().heightIn(min = 40.dp).clip(RoundedCornerShape(10.dp))
                    .background((if (isContext) theme.gold else theme.accent(item)).copy(alpha = 0.16f))
                    .clickable { open(item) }.spokenAs("${item.shownTitle}, all day").padding(horizontal = 12.dp),
                Alignment.CenterStart,
            ) {
                Text(
                    (if (isContext) "✦ " else "") + item.shownTitle, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = ui(14, 500, if (isContext) theme.goldText else theme.textPrimary),
                )
            }
        }
    }
    HorizontalDivider(color = theme.border)
}

@Composable
private fun HourGrid(scale: GridScale, gutter: Dp, now: Int?, scroll: ScrollState, pick: (IntRange?) -> Unit, add: (IntRange) -> Unit) {
    val theme = LocalTheme.current
    val measurer = rememberTextMeasurer(cacheSize = 24)
    val label = ui(12, color = theme.textTertiary)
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
            var anchor = 0f
            var finger = 0f // in the visible part, which moves over the grid while scrolling
            var isDragged = false
            var picked: IntRange? = null
            var edge: Job? = null
            fun update() {
                val y = finger + scroll.value
                isDragged = isDragged || abs(y - anchor) > viewConfiguration.touchSlop
                val next = if (isDragged) current.span(gridY(anchor), gridY(y)) else current.holdSpan(gridY(anchor))
                if (picked != null && next != picked) haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
                picked = next
                pick(next)
            }
            // Near the top or bottom edge the day keeps scrolling, to reach hours out of view; -1 to 1.
            fun depth(): Float {
                val zone = EDGE.toPx()
                return ((minOf(0f, finger - zone) + maxOf(0f, finger - scroll.viewportSize + zone)) / zone).coerceIn(-1f, 1f)
            }
            fun finish() {
                edge?.cancel()
                picked = null
                pick(null)
            }
            detectDragGesturesAfterLongPress(
                onDragStart = {
                    anchor = it.y
                    finger = it.y - scroll.value
                    isDragged = false
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    update()
                },
                onDrag = { change, _ ->
                    finger = change.position.y - scroll.value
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
                onDragCancel = { finish() },
                onDragEnd = {
                    val chosen = picked
                    finish()
                    chosen?.let(choose)
                },
            )
        },
    ) {
        for (h in 0..24) {
            if (scale.hides(h)) continue
            val y = (TOP + scale.y(h * 60).dp).toPx()
            drawRect(theme.gridLine, Offset(gutter.toPx(), y), Size(size.width - gutter.toPx(), 1.dp.toPx()))
            // The current time is written there instead.
            if (h == 24 || now != null && abs(scale.y(h * 60) - scale.y(now)) < 14 * fontScale) continue
            val text = measurer.measure("%02d:00".format(Locale.ROOT, h), label)
            drawText(text, topLeft = Offset(gutter.toPx() - 10.dp.toPx() - text.size.width, y - text.size.height / 2f))
        }
    }
}

/** The time being chosen for a new event. */
@Composable
private fun Picked(scale: GridScale, minutes: IntRange, modifier: Modifier) {
    val theme = LocalTheme.current
    val (from, to) = scale.y(minutes.first) to scale.y(minutes.last)
    val shape = RoundedCornerShape(8.dp)
    fun clock(minute: Int) = "%02d:%02d".format(Locale.ROOT, minute / 60, minute % 60)
    Box(
        Modifier.offset(y = TOP + from.dp).then(modifier).fillMaxWidth().height((to - from).dp).testTag("picked-time")
            .clip(shape).background(theme.surface.copy(alpha = 1f)).background(theme.gold.copy(alpha = 0.18f)).border(1.5.dp, theme.gold, shape),
    ) {
        Text(
            "${clock(minutes.first)}–${clock(minutes.last)} · ${durationText(minutes.last - minutes.first)}", Modifier.padding(horizontal = 10.dp),
            style = ui(13, 600, theme.goldText).copy(lineHeight = ui(15).fontSize), maxLines = 1,
        )
    }
}

@Composable
private fun Seam(quiet: QuietHours, modifier: Modifier, unfold: () -> Unit) {
    val theme = LocalTheme.current
    Box(
        modifier.fillMaxWidth().height((quiet.seamPx - 4).dp).clip(CircleShape).background(theme.sky)
            .border(1.dp, theme.gold.copy(alpha = 0.35f), CircleShape).clickable(onClickLabel = "Show the early hours", onClick = unfold),
        Alignment.Center,
    ) {
        val early = if (quiet.hiddenItemCount > 0) " · ${quiet.hiddenItemCount} early" else ""
        Text(quiet.label + early, style = ui(12, 500, theme.goldText))
    }
}

@Composable
private fun EventBlock(timed: TimedItem, gutter: Dp, width: Dp, companion: ZoneId?, open: () -> Unit) {
    val theme = LocalTheme.current
    val column = width / timed.columnCount.coerceAtLeast(1)
    fun at(span: LayoutSpan) = Modifier.offset(gutter + column * timed.columnIndex, TOP + span.topPx.dp).width(column - 3.dp)
    timed.prepWing?.let { Wing(it, "prep", theme.gold, theme.goldText, at(it)) }
    timed.travelWing?.let { Wing(it, "travel", theme.teal, theme.tealText, at(it)) }
    timed.recoveryWing?.let { Wing(it, "recovery", theme.blue, theme.blueText, at(it)) }
    EventCard(timed, companion, at(timed.coreSpan).height(maxOf(timed.coreSpan.heightPx - 2, 18.0).dp), open)
}

/** Prep, travel or recovery time, hatched like a margin around the event. */
@Composable
private fun Wing(span: LayoutSpan, label: String, tint: Color, text: Color, modifier: Modifier) {
    Box(
        modifier.height(maxOf(span.heightPx - 1, 2.0).dp).clip(RoundedCornerShape(6.dp)).background(tint.copy(alpha = 0.10f))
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
private fun EventCard(timed: TimedItem, companion: ZoneId?, modifier: Modifier, open: () -> Unit) {
    val theme = LocalTheme.current
    val accent = theme.accent(timed)
    val item = timed.item
    val height = timed.coreSpan.heightPx
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val shape = RoundedCornerShape(8.dp)
    val title = if (timed.busyOnly) "Busy" else item.shownTitle
    val place = item.location.takeIf { it.isNotEmpty() && !timed.busyOnly }
    val spoken = listOfNotNull(
        title, "${timed.startLabel} to ${timed.endLabel}",
        "${item.buffers.travelMin} minutes travel before".takeIf { item.buffers.travelMin > 0 },
        place, "overlaps another event".takeIf { timed.hasCoreConflict }, "done".takeIf { item.isCompleted },
    ).joinToString(", ")
    Row(
        modifier.alpha(if (item.isCompleted) 0.6f else 1f).clip(shape).background(theme.surface)
            .background(accent.copy(alpha = if (theme.isDark) 0.20f else 0.14f))
            .then(if (timed.hasCoreConflict) Modifier.border(1.5.dp, theme.coral, shape) else Modifier)
            .clickable(enabled = !timed.busyOnly, onClick = open)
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
        Spacer(Modifier.width(4.dp).height(height.dp).background(accent))
        Column(Modifier.padding(start = 7.dp, end = 6.dp, top = if (height >= 30 * scale) 5.dp else 0.dp)) {
            Text(
                title, style = ui(14, 600, theme.textPrimary).copy(lineHeight = ui(17).fontSize), maxLines = if (height >= 60 * scale) 2 else 1, overflow = TextOverflow.Ellipsis,
                textDecoration = TextDecoration.LineThrough.takeIf { item.isCompleted },
            )
            if (height >= 40 * scale) {
                Text(times(timed, companion), style = ui(12, color = theme.textSecondary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (height >= 76 * scale && place != null) {
                Text(place, style = ui(12, color = theme.textTertiary), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

private fun times(timed: TimedItem, companion: ZoneId?): String {
    val own = "${timed.startLabel}–${timed.endLabel}"
    val fixed = timed.item.timeMode as? TimeMode.FixedUtc
    // Side by side there is only room for the event's own time.
    if (timed.columnCount > 1 || companion == null || fixed == null) return own
    return "$own · ${fixed.startUtc.toInstant().local(companion).clock()} ${companion.city}"
}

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

/** Celestial gold horizon at the current time. */
@Composable
private fun NowLine(scale: GridScale, now: Int) {
    val theme = LocalTheme.current
    Row(
        Modifier.offset(y = TOP + scale.y(now).dp - 10.dp).height(20.dp).padding(start = 8.dp).clearAndSetSemantics { },
        Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
    ) {
        val clock = "%02d:%02d".format(Locale.ROOT, now / 60, now % 60)
        Text(clock, Modifier.background(theme.sky).padding(horizontal = 3.dp), style = ui(12, 600, theme.goldText))
        Text("✦", style = ui(10, color = theme.goldText))
        Spacer(Modifier.weight(1f).height(1.5.dp).background(theme.gold))
    }
}
