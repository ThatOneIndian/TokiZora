package app.hoshizora.tokizora.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.ItemCopy
import app.hoshizora.tokizora.model.Copies

/** A thin strip (3 dp) in each other calendar's colour at the trailing edge of a card. Nothing without copies. */
@Composable
fun Modifier.copiesStrip(copies: List<ItemCopy>): Modifier {
    if (copies.isEmpty()) return this
    val theme = LocalTheme.current
    val colors = Copies.strips(copies).map { copy -> (copy.colorHex ?: theme.layerColors[copy.calendarId])?.let(theme::accent) ?: theme.gold }
    return drawWithContent {
        drawContent()
        val width = 3.dp.toPx()
        for ((i, color) in colors.withIndex()) drawRect(color, Offset(size.width - width * (i + 1), 0f), Size(width, size.height))
    }
}

/** "Also in Work, Family" with the calendars named as in Calendars; null without copies. */
@Composable
fun copiesNote(copies: List<ItemCopy>): String? = Copies.note(copies, LocalCalendarNames.current)
