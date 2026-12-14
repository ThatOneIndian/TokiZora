package app.hoshizora.tokizora.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Modifier
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.CalendarStore

/** How the calendar looks: what Month and the widget draw behind busy days. */
@Composable
fun ViewCard(store: CalendarStore) = Card("Calendar") {
    val context = LocalContext.current
    val settings = store.settings
    Switching("Shade busy days", settings.shadeBusyDays, Modifier.testTag("shade-busy")) {
        settings.shadeBusyDays = it
        AgendaWidget.refresh(context)
    }
    Note("A faint wash behind days with a lot planned, in Month and the month widget.")
}
