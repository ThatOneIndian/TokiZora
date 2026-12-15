package app.hoshizora.tokizora.ui

import androidx.compose.foundation.background
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp

/** How a card of an item is drawn. One place decides it, so Day, Week and Agenda agree. */
data class CardLook(val fill: Float, val isDashed: Boolean)

fun cardLook(isDark: Boolean, isTentative: Boolean): CardLook = when {
    // Pencilled in: lighter, with a dashed edge.
    isTentative -> CardLook(if (isDark) 0.10f else 0.07f, isDashed = true)
    else -> CardLook(if (isDark) 0.20f else 0.14f, isDashed = false)
}

/** All-day rows and chips are a little stronger than timed cards. */
fun bannerLook(isTentative: Boolean) = CardLook(if (isTentative) 0.08f else 0.16f, isTentative)

/** The fill in the item's colour and, for a look that has one, the dashed border. */
fun Modifier.looked(look: CardLook, color: Color, radius: Int = 8): Modifier = background(color.copy(alpha = look.fill)).then(
    if (!look.isDashed) Modifier else Modifier.drawBehind {
        val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
        drawRoundRect(color, cornerRadius = CornerRadius(radius.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = dash))
    },
)
