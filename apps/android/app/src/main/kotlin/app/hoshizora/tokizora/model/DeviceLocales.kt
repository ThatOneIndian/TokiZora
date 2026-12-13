package app.hoshizora.tokizora.model

import android.content.Context
import android.text.format.DateFormat
import androidx.core.text.util.LocalePreferences
import app.hoshizora.tokizora.core.DeviceLocale
import app.hoshizora.tokizora.core.WeekStart
import java.time.temporal.WeekFields
import java.util.Locale

/** What the phone says about the clock and the first day of the week. */
object DeviceLocales {
    fun read(context: Context): DeviceLocale =
        DeviceLocale(DateFormat.is24HourFormat(context).not(), weekStart(LocalePreferences.getFirstDayOfWeek(), Locale.getDefault()))

    /**
     * `setting` is what the phone's regional settings give (`sun`, `mon`, ...), empty when it has no
     * opinion; then the language's own habit counts.
     */
    fun weekStart(setting: String, locale: Locale): WeekStart = when (setting) {
        LocalePreferences.FirstDayOfWeek.SUNDAY -> WeekStart.Sunday
        LocalePreferences.FirstDayOfWeek.SATURDAY -> WeekStart.Saturday
        LocalePreferences.FirstDayOfWeek.MONDAY -> WeekStart.Monday
        LocalePreferences.FirstDayOfWeek.TUESDAY, LocalePreferences.FirstDayOfWeek.WEDNESDAY, LocalePreferences.FirstDayOfWeek.THURSDAY,
        LocalePreferences.FirstDayOfWeek.FRIDAY -> WeekStart.Monday
        else -> WeekStart.of(WeekFields.of(locale).firstDayOfWeek)
    }
}
