package app.hoshizora.tokizora.core

import java.time.DayOfWeek
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** First day of the week (`WeekStart` in crates/tokizora-core/src/model.rs). */
@Serializable
enum class WeekStart(val label: String, val day: DayOfWeek) {
    @SerialName("sunday") Sunday("Sunday", DayOfWeek.SUNDAY),
    @SerialName("monday") Monday("Monday", DayOfWeek.MONDAY),
    @SerialName("saturday") Saturday("Saturday", DayOfWeek.SATURDAY);

    companion object {
        /** Anything but Sunday or Saturday counts as Monday, as everywhere in Tokizora. */
        fun of(day: DayOfWeek) = when (day) {
            DayOfWeek.SUNDAY -> Sunday
            DayOfWeek.SATURDAY -> Saturday
            else -> Monday
        }
    }
}

/** What the phone says about clocks and weeks. Never saved: sent to every engine when it starts and when it changes. */
@Serializable
data class DeviceLocale(val hour12: Boolean = false, val weekStart: WeekStart = WeekStart.Monday)

/**
 * `EnginePreferences` of the core, saved with the calendar and undoable. Every field is here, and
 * [Engine.editPreferences] keeps what this class does not know, so an edit of one setting never
 * resets another.
 */
@Serializable
data class EnginePreferences(
    val syncLocalOnlyItems: Boolean = false,
    val defaultRecurrenceTzMode: String = "origin",
    /** Null follows the phone. */
    val weekStart: WeekStart? = null,
    /** Countries whose holidays are shown: `jp`, `us`. */
    val holidays: List<String> = emptyList(),
    /** The city whose sun and moon are shown, from `listCities`. Null shows none. */
    val skyCity: String? = null,
    /** Golden hour from the horizon up instead of from a little below it. */
    val goldenAboveHorizon: Boolean = false,
    /** Show an event once for every calendar that has it; normally copies are shown as one. */
    val showEveryCopy: Boolean = false,
) {
    companion object {
        /** The fields above, as the core names them. */
        val FIELDS = setOf("syncLocalOnlyItems", "defaultRecurrenceTzMode", "weekStart", "holidays", "skyCity", "goldenAboveHorizon", "showEveryCopy")
    }
}

/** A holiday calendar that can be switched on (`HolidayCalendar` in crates/tokizora-core/src/holidays.rs). */
@Serializable
data class HolidayCalendar(val country: String, val calendarId: String, val name: String, val colorHex: String, val isOn: Boolean)
