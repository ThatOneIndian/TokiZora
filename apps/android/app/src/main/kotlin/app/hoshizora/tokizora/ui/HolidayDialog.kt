package app.hoshizora.tokizora.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.whenText
import app.hoshizora.tokizora.model.CalendarStore

/** A holiday, looked at: nothing here edits, moves, completes or deletes it. */
@Composable
fun HolidayDialog(item: CalendarItem, store: CalendarStore, screens: Screens) {
    val theme = LocalTheme.current
    val calendar = store.holidayCalendars.firstOrNull { it.calendarId == item.calendarId }?.name
    AlertDialog(
        { screens.holiday = null }, containerColor = theme.elevated,
        title = { Text(item.shownTitle, style = ui(20, 600)) },
        text = {
            Column(Modifier.testTag("holiday-view"), Arrangement.spacedBy(6.dp)) {
                if (item.notes.isNotBlank()) Text(item.notes, style = ui(17, color = theme.textPrimary))
                Text(item.whenText(store.settings.viewZone, store.hour12), style = ui(15, color = theme.textSecondary))
                if (calendar != null) Text(calendar, style = ui(15, color = theme.textSecondary))
            }
        },
        confirmButton = { TextButton({ screens.holiday = null }, Modifier.testTag("holiday-close")) { Text("Close", color = theme.goldText) } },
    )
}
