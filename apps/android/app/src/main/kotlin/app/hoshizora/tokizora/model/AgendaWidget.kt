package app.hoshizora.tokizora.model

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.widget.RemoteViews
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.core.net.toUri
import app.hoshizora.tokizora.MainActivity
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.TokizoraApp
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.ProjectedDay
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.core.minuteOfDay
import app.hoshizora.tokizora.core.markedTitle
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.core.text
import app.hoshizora.tokizora.ui.Theme
import app.hoshizora.tokizora.ui.isDaylight
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.util.concurrent.Executors

/** What is left of today, then tomorrow. */
class Agenda(val lines: List<Line>, val nextChange: LocalDateTime) {
    class Line(val date: LocalDate, val startMin: Int, val time: String, val title: String, val occurrenceId: String, val color: (Theme) -> Color)

    companion object {
        fun of(days: List<ProjectedDay>, now: LocalDateTime): Agenda {
            val seen = mutableSetOf<String>()
            var nextChange = now.toLocalDate().plusDays(1).atStartOfDay()
            val lines = days.flatMap { day ->
                val date = LocalDate.parse(day.date)
                val isToday = date == now.toLocalDate()
                val allDay = (day.contextRibbons + day.allDayItems).filter { !it.isCompleted }.map { item ->
                    val mark = if (item.kind == ItemKind.Context) "✦ " else ""
                    Line(date, 0, "All day", mark + item.markedTitle, item.id) { theme -> if (item.kind == ItemKind.Context) theme.gold else theme.accent(item) }
                }
                val timed = day.timedItems.filter { !it.item.isCompleted && !it.busyOnly && (!isToday || it.endMin > now.minuteOfDay) }.sortedBy { it.startMin }.map { timed ->
                    if (isToday) nextChange = minOf(nextChange, date.atStartOfDay().plusMinutes(timed.endMin.toLong()))
                    Line(date, timed.startMin, timed.startLabel, timed.item.markedTitle, timed.occurrenceId) { it.accent(timed) }
                }
                // A trip or a night train is listed once, on its first day.
                (allDay + timed).filter { seen.add(it.occurrenceId) }
            }
            return Agenda(lines, nextChange)
        }
    }
}

/** Something on the home screen. Redrawn after every change, when something ends and at midnight. */
abstract class HomeWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        // Adding, resizing, the clock and the hourly update all mean the same here.
        val pending = goAsync()
        AgendaWidget.refresh(context) { pending?.finish() }
    }
}

/** The agenda on the home screen. What all widgets share is here too. */
class AgendaWidget : HomeWidget() {
    companion object {
        const val QUICK_ADD = "app.hoshizora.tokizora.QUICK_ADD"
        const val OPEN_DAY = "app.hoshizora.tokizora.OPEN_DAY"
        const val OPEN_ITEM = "app.hoshizora.tokizora.OPEN_ITEM"
        private val worker = Executors.newSingleThreadExecutor()

        fun canPin(context: Context) = AppWidgetManager.getInstance(context)?.isRequestPinAppWidgetSupported == true

        /** The phone asks where to put it. */
        fun pin(context: Context, widget: Class<out HomeWidget>) {
            AppWidgetManager.getInstance(context).requestPinAppWidget(ComponentName(context, widget), null, null)
        }

        fun refresh(context: Context, done: () -> Unit = {}) {
            val app = context.applicationContext
            val widgets = AppWidgetManager.getInstance(app)
            fun ids(widget: Class<out HomeWidget>) = widgets?.getAppWidgetIds(ComponentName(app, widget)) ?: IntArray(0)
            val agendas = ids(AgendaWidget::class.java)
            val months = ids(MonthWidget::class.java)
            val countdowns = ids(CountdownWidget::class.java)
            if (agendas.isEmpty() && months.isEmpty() && countdowns.isEmpty()) return done()
            worker.execute {
                try {
                    draw(app, widgets, agendas, months, countdowns)
                } catch (e: Exception) {
                    // For example a damaged file; the app itself reports those.
                    Log.w("Tokizora", "Widget not updated", e)
                } finally {
                    done()
                }
            }
        }

        private fun draw(app: Context, widgets: AppWidgetManager, agendas: IntArray, months: IntArray, countdowns: IntArray) {
            val settings = AppSettings(TokizoraApp.storage(app))
            val zone = settings.viewZone
            val now = Instant.now().local(zone)
            val today = now.toLocalDate()
            val engine = TokizoraApp.engine(app)
            // Whichever day the week starts on, the month's weeks lie within a week of its ends.
            val first = if (months.isEmpty()) today else today.withDayOfMonth(1).minusDays(6)
            val last = if (months.isEmpty()) today.plusDays(1) else today.withDayOfMonth(today.lengthOfMonth()).plusDays(6)
            if (settings.deviceCalendarsOn) engine.setDevice(DeviceCalendars.read(app, settings.hiddenDeviceCalendars, first, maxOf(last, today.plusDays(1))).content)
            val agenda = Agenda.of(engine.range(today, today.plusDays(1), zone).days, now)
            val isNight = app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            val theme = when (settings.appearance) {
                Appearance.Yozora -> Theme.Yozora
                Appearance.Asazora -> Theme.Asazora
                Appearance.System -> if (isNight) Theme.Yozora else Theme.Asazora
                Appearance.DynamicSky -> if (isDaylight(runCatching { engine.skyLight(today, zone) }.getOrDefault(emptyList()), now.minuteOfDay)) Theme.Asazora else Theme.Yozora
            }.copy(layerColors = engine.layerColors())
            val hour12 = DeviceLocales.read(app).hour12
            for (id in agendas) widgets.updateAppWidget(id, views(app, agenda, today, zone, theme, rows(app, widgets.getAppWidgetOptions(id)), hour12))
            if (months.isNotEmpty()) {
                val days = engine.month(YearMonth.from(today), zone).days
                for (id in months) widgets.updateAppWidget(id, MonthWidget.views(app, days, today, theme, height(widgets.getAppWidgetOptions(id), 300), settings.shadeBusyDays))
            }
            if (countdowns.isNotEmpty()) {
                val next = engine.countdowns(zone, 1).firstOrNull()
                for (id in countdowns) widgets.updateAppWidget(id, CountdownWidget.views(app, next, today, theme, widgets.getAppWidgetOptions(id)))
            }

            // Does not wake the phone; it runs when the screen is next on.
            val again = PendingIntent.getBroadcast(
                app, 0, Intent(app, AgendaWidget::class.java).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            app.getSystemService(AlarmManager::class.java).set(AlarmManager.RTC, agenda.nextChange.atZone(zone).toInstant().toEpochMilli(), again)
        }

        private fun height(options: Bundle, otherwise: Int) = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 } ?: otherwise

        /** How many lines fit under the title at this size. */
        private fun rows(app: Context, options: Bundle): Int {
            val line = 36 * app.resources.configuration.fontScale.coerceAtLeast(1f)
            return ((height(options, 150) - 62) / line).toInt().coerceIn(1, 14)
        }

        /** A text size in dp, as the phone's text setting makes it. */
        private fun sp(app: Context, size: Float) = app.resources.displayMetrics.let { TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, size, it) / it.density }

        private fun views(app: Context, agenda: Agenda, today: LocalDate, zone: ZoneId, theme: Theme, rows: Int, hour12: Boolean): RemoteViews {
            val root = RemoteViews(app.packageName, R.layout.widget)
            root.setInt(android.R.id.background, "setBackgroundResource", if (theme.isDark) R.drawable.widget_night else R.drawable.widget_day)
            root.setTextViewText(R.id.widget_title, today.text("EEE, MMM d"))
            root.setTextColor(R.id.widget_title, theme.textPrimary.toArgb())
            root.setInt(R.id.widget_add, "setColorFilter", theme.goldText.toArgb())
            root.setOnClickPendingIntent(R.id.widget_add, open(app, "add") { setAction(QUICK_ADD) })
            root.setOnClickPendingIntent(android.R.id.background, open(app, "today") {})
            root.removeAllViews(R.id.widget_lines)

            fun note(text: String) {
                val view = RemoteViews(app.packageName, R.layout.widget_note)
                view.setTextViewText(R.id.widget_note, text)
                view.setTextColor(R.id.widget_note, theme.textSecondary.toArgb())
                root.addView(R.id.widget_lines, view)
            }
            var left = rows
            if (agenda.lines.none { it.date == today }) {
                note("Room to breathe")
                left--
            }
            var day = today
            for (line in agenda.lines) {
                if (line.date != day) {
                    // A heading alone at the bottom says nothing.
                    if (left < 2) break
                    note("Tomorrow")
                    left--
                    day = line.date
                }
                if (left-- <= 0) break
                val view = RemoteViews(app.packageName, if (hour12) R.layout.widget_line_12 else R.layout.widget_line)
                view.setInt(R.id.widget_bar, "setColorFilter", line.color(theme).toArgb())
                view.setTextViewText(R.id.widget_time, line.time)
                // `10:30 PM` at the largest text would leave no room for titles, so it grows only this far.
                if (hour12) view.setTextViewTextSize(R.id.widget_time, TypedValue.COMPLEX_UNIT_DIP, minOf(sp(app, 13f), 17f))
                view.setTextColor(R.id.widget_time, theme.textSecondary.toArgb())
                view.setTextViewText(R.id.widget_name, line.title)
                view.setTextColor(R.id.widget_name, theme.textPrimary.toArgb())
                val start = line.date.atStartOfDay().plusMinutes(line.startMin.toLong()).atZone(zone).toInstant().toEpochMilli()
                view.setOnClickPendingIntent(
                    R.id.widget_line,
                    open(app, "${line.occurrenceId}@$start") { putExtra(Alerts.EXTRA_OCCURRENCE, line.occurrenceId).putExtra(Alerts.EXTRA_START, start) },
                )
                root.addView(R.id.widget_lines, view)
            }
            return root
        }

        fun open(app: Context, key: String, fill: Intent.() -> Unit): PendingIntent {
            val intent = Intent(app, MainActivity::class.java)
                .setData("tokizora:widget/$key".toUri()) // Keeps each line's intent separate.
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .apply(fill)
            return PendingIntent.getActivity(app, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}
