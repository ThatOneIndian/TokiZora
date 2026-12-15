package app.hoshizora.tokizora.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.clickable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.Moon
import app.hoshizora.tokizora.core.SkyDay
import app.hoshizora.tokizora.model.CalendarStore
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The lit part of the moon as a polygon in a unit disc (x to the right, y down): the outer edge on
 * the lit side, then the terminator, half an ellipse as wide as the moon is far from half. Waxing is
 * lit on the right, waning on the left, and both swap south of the equator. Nothing when it is new.
 */
fun litOutline(lit: Double, isWaxing: Boolean, isNorth: Boolean, steps: Int = 32): List<Pair<Double, Double>> {
    if (lit <= 0.005) return emptyList()
    val side = if (isWaxing == isNorth) 1.0 else -1.0
    val width = abs(1 - 2 * lit)
    // Fewer than half: the terminator bulges towards the lit edge; more: away from it.
    val bulge = if (lit < 0.5) 1.0 else -1.0
    val limb = (0..steps).map { i -> (PI * i / steps).let { side * sin(it) to -cos(it) } }
    val terminator = (steps downTo 0).map { i -> (PI * i / steps).let { side * bulge * width * sin(it) to -cos(it) } }
    return limb + terminator.drop(1).dropLast(1)
}

/** What a screen reader says of a day's sky: "Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44." */
fun skySpoken(day: SkyDay): String {
    val moon = "${day.moon.name}, ${(day.moon.lit * 100).roundToInt()}% lit."
    val sun = day.polar ?: listOfNotNull(day.sunriseLabel?.let { "Sunrise $it" }, day.sunsetLabel?.let { "sunset $it" }).joinToString(", ")
    return if (sun.isEmpty()) moon else "$moon $sun."
}

/** The line next to the moon: `6:47 ↑ 16:44 ↓`, or what the polar day says instead. */
fun skyLine(day: SkyDay): String = day.polar ?: "${day.sunriseLabel ?: "–"} ↑ ${day.sunsetLabel ?: "–"} ↓"

/** The month cell says "full moon" and the like on the four principal phases only. */
fun principalMoon(day: SkyDay?): String? = day?.moon?.takeIf { it.phase.isPrincipal }?.name?.lowercase()

/** A small drawn moon: a faint disc with a hairline, the lit share over it. Never an emoji. */
@Composable
fun MoonDisc(moon: Moon, isNorth: Boolean, size: Dp, modifier: Modifier = Modifier) {
    val theme = LocalTheme.current
    val light = if (theme.isDark) Color(0xFFF1DFA6) else theme.gold
    val outline = litOutline(moon.lit, moon.isWaxing, isNorth)
    Canvas(modifier.size(size)) {
        val radius = this.size.minDimension / 2
        val center = Offset(radius, radius)
        drawCircle(theme.textTertiary.copy(alpha = 0.22f), radius)
        if (outline.isNotEmpty()) {
            val path = Path().apply {
                outline.forEachIndexed { i, (x, y) ->
                    val point = Offset(center.x + (x * radius).toFloat(), center.y + (y * radius).toFloat())
                    if (i == 0) moveTo(point.x, point.y) else lineTo(point.x, point.y)
                }
                close()
            }
            drawPath(path, light)
        }
        drawCircle(theme.textTertiary.copy(alpha = 0.7f), radius - 0.4.dp.toPx(), style = Stroke(0.8.dp.toPx()))
    }
}

/** Under the Day header, for the day on screen: the moon and when the sun rises and sets. Nothing while no city is chosen. */
@Composable
fun SkyLine(store: CalendarStore) {
    val city = store.skyCity ?: return
    val day = store.sky(store.selectedDay, store.selectedDay)[store.selectedDay] ?: return
    val theme = LocalTheme.current
    var isOpen by rememberSaveable { mutableStateOf(false) }
    if (isOpen) SkyCard(city, day) { isOpen = false }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClickLabel = "Open the sky card") { isOpen = true }.padding(end = 16.dp).spokenAs(skySpoken(day)).testTag("sky-line"),
        Arrangement.spacedBy(6.dp, Alignment.End), Alignment.CenterVertically,
    ) {
        MoonDisc(day.moon, city.lat >= 0, 14.dp)
        Text(skyLine(day), style = ui(12, color = theme.textSecondary), maxLines = 1)
    }
}
