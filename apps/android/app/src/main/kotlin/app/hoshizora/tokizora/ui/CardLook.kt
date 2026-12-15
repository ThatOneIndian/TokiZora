package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem

/**
 * How a card of an item is drawn: the wash of its colour over the surface, the strength of its edge (0 to 1) and
 * whether that edge is dashed. One place decides it, so Day, Week and Agenda agree.
 */
data class CardLook(val fill: Float, val isDashed: Boolean, val edge: Float = 1f)

/** Pencilled in: lighter, with a dashed edge. Softened (a repeating item, when asked for): about half the fill and a lighter edge. Both can hold at once. */
fun cardLook(isDark: Boolean, isTentative: Boolean, isSoft: Boolean = false): CardLook {
    val fill = when {
        isTentative -> if (isDark) 0.10f else 0.07f
        else -> if (isDark) 0.20f else 0.14f
    }
    return if (isSoft) CardLook(fill * 0.5f, isTentative, edge = 0.6f) else CardLook(fill, isTentative)
}

/** All-day rows and chips are a little stronger than timed cards. */
fun bannerLook(isTentative: Boolean) = CardLook(if (isTentative) 0.08f else 0.16f, isTentative)

val CalendarItem.repeats: Boolean get() = recurrenceMasterId != null || rrule != null

/** The fill in the item's colour and, for a look that has one, the dashed border. */
fun Modifier.looked(look: CardLook, color: Color, radius: Int = 8): Modifier = background(color.copy(alpha = look.fill)).then(
    if (!look.isDashed) Modifier else Modifier.drawBehind {
        val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
        drawRoundRect(color.copy(alpha = look.edge), cornerRadius = CornerRadius(radius.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = dash))
    },
)
