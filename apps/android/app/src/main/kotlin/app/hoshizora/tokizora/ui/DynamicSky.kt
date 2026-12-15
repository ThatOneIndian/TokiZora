package app.hoshizora.tokizora.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.LightStop
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.Appearance

// Dynamic sky: the theme follows the sun, and the timeline's canvas shades between the two palettes'
// canvases through the day.

/** Light from this on counts as day: the theme is Asazora. */
const val DAYLIGHT = 0.5

fun isDaylight(stops: List<LightStop>, minute: Int) = SkyBackdrop(stops).light(minute) >= DAYLIGHT

/**
 * Where between the night canvas (0) and the day canvas (1) a moment of light lies. The middle greys
 * are the only colours neither palette's ink reads well on, so they are passed quickly.
 */
fun skyShade(light: Double): Double {
    val t = ((light - 0.3) / 0.4).coerceIn(0.0, 1.0)
    return t * t * (3 - 2 * t)
}

fun skyCanvas(light: Double): Color = lerp(Theme.Yozora.sky, Theme.Asazora.sky, skyShade(light).toFloat())

fun contrast(a: Color, b: Color): Double {
    val (high, low) = maxOf(a.luminance(), b.luminance()) to minOf(a.luminance(), b.luminance())
    return (high + 0.05) / (low + 0.05)
}

private const val READABLE = 4.5

/**
 * The ink of whichever palette reads better on [canvas]. In the narrow band of greys where neither
 * reaches 4.5:1 it is pushed, as little as it takes, towards black or white.
 */
fun skyInk(canvas: Color): Color {
    val best = listOf(Theme.Yozora.textPrimary, Theme.Asazora.textPrimary).maxBy { contrast(it, canvas) }
    if (contrast(best, canvas) >= READABLE) return best
    val extreme = if (canvas.luminance() > 0.179f) Color.Black else Color.White
    return (1..10).map { lerp(best, extreme, it / 10f) }.first { contrast(it, canvas) >= READABLE }
}

/** [wanted] where one of them reads on [canvas], else the plain ink. */
fun skyAccent(canvas: Color, wanted: List<Color>): Color = wanted.maxBy { contrast(it, canvas) }.takeIf { contrast(it, canvas) >= READABLE } ?: skyInk(canvas)

/** The light of one day at each quarter of an hour, as colours for a timeline to be drawn on. */
class SkyBackdrop(private val stops: List<LightStop>) {
    /** Between the two stops around [minute]; 0 (night) when there are none. */
    fun light(minute: Int): Double {
        if (stops.isEmpty()) return 0.0
        val after = stops.indexOfFirst { it.min >= minute }
        if (after < 0) return stops.last().light
        if (after == 0 || stops[after].min == minute) return stops[after].light
        val (a, b) = stops[after - 1] to stops[after]
        return a.light + (b.light - a.light) * (minute - a.min) / (b.min - a.min)
    }

    fun canvas(minute: Int): Color = skyCanvas(light(minute))
    fun ink(minute: Int): Color = skyInk(canvas(minute))
    fun gold(minute: Int): Color = skyAccent(canvas(minute), listOf(Theme.Yozora.goldText, Theme.Asazora.goldText))

    /** A vertical gradient through every stop; [y] says where in pixels a minute is drawn. */
    fun brush(y: (Int) -> Float, height: Float): Brush {
        val colors = stops.map { (y(it.min) / height).coerceIn(0f, 1f) to canvas(it.min) }
        return Brush.verticalGradient(*colors.ifEmpty { listOf(0f to Theme.Yozora.sky, 1f to Theme.Yozora.sky) }.toTypedArray(), startY = 0f, endY = height)
    }
}

/** The theme choice: two rows of two, so every name fits whole. */
@Composable
fun AppearanceChoice(settings: AppSettings, tag: String = "theme") {
    val theme = LocalTheme.current
    val rows = Appearance.entries.chunked(2)
    Column(Modifier.padding(vertical = 4.dp)) {
        for ((r, row) in rows.withIndex()) {
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(top = if (r == 0) 0.dp else 8.dp)) {
                row.forEachIndexed { i, option ->
                    SegmentedButton(
                        settings.appearance == option, { settings.appearance = option }, SegmentedButtonDefaults.itemShape(i, row.size),
                        Modifier.testTag("$tag-${option.name}"), icon = { },
                        colors = SegmentedButtonDefaults.colors(activeBorderColor = theme.gold, inactiveContainerColor = theme.elevated),
                    ) { CappedText(1f) { Text(option.label, style = ui(14, 500), maxLines = 1) } }
                }
            }
        }
    }
}
