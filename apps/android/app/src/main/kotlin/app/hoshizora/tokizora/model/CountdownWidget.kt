package app.hoshizora.tokizora.model

import android.content.Context
import android.os.Bundle
import android.appwidget.AppWidgetManager
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.compose.ui.graphics.toArgb
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.Countdown
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.model.AgendaWidget.Companion.open
import app.hoshizora.tokizora.ui.Theme
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** What the Countdown widget says. The number is a word for today and tomorrow; with nothing to wait for it is missing. */
class CountdownFace(val big: String?, val unit: String?, val title: String, val spoken: String) {
    companion object {
        const val EMPTY = "Nothing to count down to"

        /** The days are worked out from the date, so a widget that was not redrawn yet is still right. */
        fun of(countdown: Countdown?, today: LocalDate): CountdownFace {
            val days = countdown?.let { ChronoUnit.DAYS.between(today, LocalDate.parse(it.date)).toInt() }
            if (countdown == null || days == null || days < 0) return CountdownFace(null, null, EMPTY, EMPTY)
            val title = countdown.item.shownTitle
            return when (days) {
                0 -> CountdownFace("Today", null, title, "$title, today")
                1 -> CountdownFace("Tomorrow", null, title, "$title, tomorrow")
                else -> CountdownFace("$days", "days", title, "$days days until $title")
            }
        }
    }
}

/** The next thing to wait for: a trip or something marked, with its days. A tap opens it. Redrawn with the other widgets, so also at midnight. */
class CountdownWidget : HomeWidget() {
    companion object {
        /** Under this height (dp) there is one row of cells: the title gets one line and the number less room. */
        private const val SHORT = 90

        fun views(app: Context, countdown: Countdown?, today: LocalDate, theme: Theme, options: Bundle): RemoteViews {
            val face = CountdownFace.of(countdown, today)
            val isShort = (options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 } ?: 150) < SHORT
            val root = RemoteViews(app.packageName, R.layout.widget_countdown)
            root.setInt(android.R.id.background, "setBackgroundResource", if (theme.isDark) R.drawable.widget_night else R.drawable.widget_day)
            // Sizes follow the phone's text setting up to a limit, as the agenda's: the box does not grow with the text.
            fun size(id: Int, sp: Float, cap: Float) = root.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, minOf(sp * app.resources.configuration.fontScale, cap))
            val isWord = face.big != null && face.unit == null
            root.setViewVisibility(R.id.countdown_row, if (face.big == null) View.GONE else View.VISIBLE)
            if (face.big != null) {
                root.setTextViewText(R.id.countdown_number, face.big)
                root.setTextColor(R.id.countdown_number, theme.goldText.toArgb())
                size(R.id.countdown_number, if (isWord) 26f else if (isShort) 32f else 40f, if (isWord) 30f else if (isShort) 36f else 46f)
            }
            root.setViewVisibility(R.id.countdown_unit, if (face.unit == null) View.GONE else View.VISIBLE)
            if (face.unit != null) {
                root.setTextViewText(R.id.countdown_unit, face.unit)
                root.setTextColor(R.id.countdown_unit, theme.textSecondary.toArgb())
                size(R.id.countdown_unit, 14f, 18f)
            }
            root.setTextViewText(R.id.countdown_title, face.title)
            root.setTextColor(R.id.countdown_title, (if (face.big == null) theme.textSecondary else theme.textPrimary).toArgb())
            root.setInt(R.id.countdown_title, "setMaxLines", if (isShort) 1 else 2)
            size(R.id.countdown_title, 15f, 19f)
            root.setContentDescription(android.R.id.background, face.spoken)
            root.setOnClickPendingIntent(
                android.R.id.background,
                if (countdown == null || face.big == null) open(app, "today") {}
                else open(app, "countdown/${countdown.item.id}") {
                    setAction(AgendaWidget.OPEN_ITEM).putExtra(AgendaWidget.OPEN_ITEM, countdown.item.id).putExtra(AgendaWidget.OPEN_DAY, countdown.date)
                },
            )
            return root
        }
    }
}
