package app.hoshizora.tokizora.model

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.model.AgendaWidget.Companion.open
import app.hoshizora.tokizora.ui.Theme
import java.time.LocalDate

/** The current month with the titles of what is on each day. A tap on a day opens it. */
class MonthWidget : HomeWidget() {
    companion object {
        /** Heights in dp, as in the layouts. */
        private const val LINE = 15
        private const val ABOVE_WEEKS = 72
        private const val DAY_NUMBER = 19

        fun views(app: Context, days: List<ProjectedDay>, today: LocalDate, theme: Theme, height: Int, isShaded: Boolean = true): RemoteViews {
            val root = RemoteViews(app.packageName, R.layout.widget_month)
            root.setInt(android.R.id.background, "setBackgroundResource", if (theme.isDark) R.drawable.widget_night else R.drawable.widget_day)
            root.setTextViewText(R.id.month_title, today.text("MMMM yyyy"))
            root.setTextColor(R.id.month_title, theme.textPrimary.toArgb())
            root.setInt(R.id.widget_add, "setColorFilter", theme.goldText.toArgb())
            root.setOnClickPendingIntent(R.id.widget_add, open(app, "add") { setAction(AgendaWidget.QUICK_ADD) })
            root.setOnClickPendingIntent(android.R.id.background, open(app, "today") {})
            root.removeAllViews(R.id.month_names)
            for (day in days.take(7)) {
                val name = RemoteViews(app.packageName, R.layout.widget_month_name)
                name.setTextViewText(R.id.month_name, LocalDate.parse(day.date).text("EEE"))
                name.setTextColor(R.id.month_name, theme.textTertiary.toArgb())
                root.addView(R.id.month_names, name)
            }
            root.removeAllViews(R.id.month_weeks)
            val weeks = days.chunked(7)
            for (week in weeks) root.addView(R.id.month_weeks, week(app, week, today, theme, (height - ABOVE_WEEKS) / weeks.size, isShaded))
            return root
        }

        private fun week(app: Context, days: List<ProjectedDay>, today: LocalDate, theme: Theme, height: Int, isShaded: Boolean): RemoteViews {
            val view = RemoteViews(app.packageName, R.layout.widget_month_week)
            view.setInt(R.id.month_line, "setBackgroundColor", theme.border.toArgb())
            val trip = days.firstNotNullOfOrNull { it.contextRibbons.firstOrNull() }
            val visible = ((height - DAY_NUMBER - if (trip == null) 0 else LINE) / LINE).coerceAtLeast(1)
            view.removeAllViews(R.id.month_days)
            for (day in days) view.addView(R.id.month_days, cell(app, day, today, theme, visible, hasTrip = trip != null, isShaded))
            if (trip != null) bar(view, trip, days, theme)
            return view
        }

        /** RemoteViews can't set widths, but shares of a row they can. */
        private fun bar(week: RemoteViews, trip: CalendarItem, days: List<ProjectedDay>, theme: Theme) {
            val covered = days.indices.filter { i -> days[i].contextRibbons.any { it.id == trip.id } }
            val rest = 7f - covered.first()
            week.setViewVisibility(R.id.month_trip, View.VISIBLE)
            week.setFloat(R.id.month_trip, "setWeightSum", 7f / rest)
            week.setFloat(R.id.month_trip_rest, "setWeightSum", rest / covered.size)
            week.setTextViewText(R.id.month_trip_name, "✦ ${trip.shownTitle}")
            week.setTextColor(R.id.month_trip_name, theme.goldText.toArgb())
            week.setInt(R.id.month_trip_back, "setColorFilter", theme.gold.toArgb())
        }

        private fun cell(app: Context, day: ProjectedDay, today: LocalDate, theme: Theme, visible: Int, hasTrip: Boolean, isShaded: Boolean): RemoteViews {
            val date = LocalDate.parse(day.date)
            val isToday = date == today
            val fade = if (date.month == today.month) 1f else 0.45f
            fun Color.faded() = copy(alpha = alpha * fade).toArgb()
            val entries = day.allDayItems.map { it.markedTitle to theme.accent(it) } +
                day.timedItems.map { (if (it.busyOnly) "Busy" else it.item.markedTitle) to theme.accent(it) }

            val view = RemoteViews(app.packageName, R.layout.widget_month_day)
            val shade = if (isShaded) theme.busyShade(day.busyLevel) else Color.Transparent
            view.setInt(R.id.month_day, "setBackgroundColor", shade.copy(alpha = shade.alpha * fade).toArgb())
            view.setTextViewText(R.id.month_number, date.text("d"))
            view.setTextColor(R.id.month_number, if (isToday) theme.onGold.toArgb() else theme.textSecondary.faded())
            if (isToday) view.setInt(R.id.month_number, "setBackgroundResource", if (theme.isDark) R.drawable.widget_today_night else R.drawable.widget_today_day)
            view.setTextViewText(R.id.month_more, if (entries.size > visible) "+${entries.size - visible}" else "")
            view.setTextColor(R.id.month_more, theme.textTertiary.faded())
            view.setViewVisibility(R.id.month_trip_space, if (hasTrip) View.VISIBLE else View.GONE)
            view.removeAllViews(R.id.month_entries)
            for ((title, color) in entries.take(visible)) {
                val pill = RemoteViews(app.packageName, R.layout.widget_month_entry)
                pill.setInt(R.id.entry_back, "setColorFilter", color.toArgb())
                pill.setInt(R.id.entry_back, "setImageAlpha", ((if (theme.isDark) 70 else 44) * fade).toInt())
                pill.setInt(R.id.entry_bar, "setColorFilter", color.toArgb())
                pill.setInt(R.id.entry_bar, "setImageAlpha", (255 * fade).toInt())
                pill.setTextViewText(R.id.entry_name, title)
                pill.setTextColor(R.id.entry_name, theme.textPrimary.faded())
                view.addView(R.id.month_entries, pill)
            }
            val spoken = (day.contextRibbons.map { it.shownTitle } + entries.map { it.first }).ifEmpty { listOf("nothing planned") }
            view.setContentDescription(R.id.month_day, (listOf(date.text("EEEE, MMMM d")) + listOfNotNull(Theme.busyWord(day.busyLevel)) + spoken).joinToString(", "))
            view.setOnClickPendingIntent(R.id.month_day, open(app, "day/$date") { setAction(AgendaWidget.OPEN_DAY).putExtra(AgendaWidget.OPEN_DAY, date.toString()) })
            return view
        }
    }
}
