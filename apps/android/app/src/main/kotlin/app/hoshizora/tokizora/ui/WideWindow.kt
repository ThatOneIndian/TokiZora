package app.hoshizora.tokizora.ui

import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** How much room the window has. A tablet in split screen can be as narrow as a phone, so only the window counts. */
enum class Room {
    /** A phone, upright or on its side. */
    Phone,

    /** A tablet upright: the bar at the side, seven days, titles with their times in Month. */
    Wide,

    /** A tablet on its side: the same, with the switch in the title row and a panel beside the calendar. */
    Panel;

    companion object {
        fun of(widthDp: Int, heightDp: Int) = when {
            widthDp < 600 || heightDp < 480 -> Phone
            widthDp < 1000 -> Wide
            else -> Panel
        }
    }
}

@Composable
fun room(): Room = LocalConfiguration.current.let { Room.of(it.screenWidthDp, it.screenHeightDp) }

/** Lists and settings keep a readable width in the middle of a tablet. */
@Composable
fun Readable(content: @Composable () -> Unit) {
    if (room() == Room.Phone) return content()
    Box(Modifier.fillMaxSize(), Alignment.TopCenter) { Box(Modifier.widthIn(max = 720.dp).fillMaxHeight()) { content() } }
}

/**
 * A page over the calendar (the form, search, a trip): the whole screen on a phone, a card in the middle
 * of a tablet. Touching beside the card is the same as Back, so the form still asks before losing anything.
 */
@Composable
fun OverPage(content: @Composable () -> Unit) {
    if (room() == Room.Phone) return content()
    val theme = LocalTheme.current
    val back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val shape = RoundedCornerShape(24.dp)
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f)).testTag("beside-page")
                .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = "Close") { back?.onBackPressed() },
        )
        Box(
            Modifier.align(Alignment.Center).windowInsetsPadding(WindowInsets.safeDrawing).consumeWindowInsets(WindowInsets.safeDrawing)
                .padding(24.dp).widthIn(max = 640.dp).heightIn(max = 900.dp).fillMaxWidth().fillMaxHeight()
                .clip(shape).background(theme.sky).border(1.dp, theme.border, shape).pointerInput(Unit) { },
        ) { content() }
    }
}
