package app.hoshizora.tokizora.model

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import app.hoshizora.tokizora.ui.Tab
import java.time.ZoneId
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

enum class Appearance(val label: String) { Yozora("Yozora"), Asazora("Asazora"), System("Match device"), DynamicSky("Dynamic sky") }

/** Where settings are kept; text only, so tests can use a map. */
interface SettingsStorage {
    operator fun get(key: String): String?
    operator fun set(key: String, value: String?)

    /** Nothing was ever stored: a fresh install. */
    fun isEmpty(): Boolean = false
}

class PreferencesStorage(private val prefs: SharedPreferences) : SettingsStorage {
    override fun get(key: String) = prefs.getString(key, null)
    override fun set(key: String, value: String?) = prefs.edit { putString(key, value) }
    override fun isEmpty() = prefs.all.isEmpty()
}

class AppSettings(private val storage: SettingsStorage) {
    var appearance by stored({ name -> Appearance.entries.find { it.name == name } ?: Appearance.Yozora }, { it.name })
    /** A faint gold wash behind busy days in Month and the month widget. */
    /** Adds the Insights page: how the time went, this week or month. */
    var insightsOn by stored({ it == "true" }, { it.toString() })
    /** On a tablet, the panel beside Day, Week and Month. */
    var sidePanel by stored({ it != "false" }, { it.toString() })
    var shadeBusyDays by stored({ it != "false" }, { it.toString() })
    /** Thin marks for golden hour, blue hour and twilight at the edge of the hour gutter. */
    var showSkyBands by stored({ it == "true" }, { it.toString() })
    /** Repeating items get a lower fill and a lighter edge on the timelines, so one-off plans stand out. */
    var softenRepeating by stored({ it == "true" }, { it.toString() })
    /** Which of Day, Week, Month and Agenda the calendar opens in. */
    var calendarView by stored({ name -> Tab.entries.find { it.name == name && it.isCalendar } ?: Tab.Day }, { it.name })
    /** Sections of To do that are folded; Later is at first. */
    var foldedTodo by stored({ it?.split(',')?.filter(String::isNotEmpty)?.toSet() ?: setOf(TaskSection.Later.name) }, { it.joinToString(",") })
    /** The full-screen permission was explained once. */
    var askedFullScreenIntent by stored({ it == "true" }, { it.toString() })
    var quietHoursCollapsed by stored({ it != "false" }, { it.toString() })

    /** `null` follows the phone. */
    var fixedZone by stored({ it }, { it })

    /** Second time zone shown next to the main one. */
    var companionZone by stored({ it }, { it })

    /** "Time to leave" / "starting soon" notifications. Off until asked for, like on the Mac. */
    var alertsOn by stored({ it == "true" }, { it.toString() })

    /** Minutes before prep and travel begin. */
    var alertLead by stored({ it?.toIntOrNull() ?: 5 }, { it.toString() })

    /** Show what is in the phone's own calendar app. Off until asked for. */
    var deviceCalendarsOn by stored({ it == "true" }, { it.toString() })
    var hiddenDeviceCalendars by stored({ it.orEmpty().split(',').filter(String::isNotEmpty).toSet() }, { it.joinToString(",") })

    var deviceZone: ZoneId by mutableStateOf(ZoneId.systemDefault())
        private set

    val viewZone: ZoneId get() = zone(fixedZone) ?: deviceZone
    val companion: ZoneId? get() = zone(companionZone)?.takeIf { it != viewZone }

    fun refreshDeviceZone() {
        deviceZone = ZoneId.systemDefault()
    }

    private fun zone(id: String?): ZoneId? = id?.let { runCatching { ZoneId.of(it) }.getOrNull() }

    private fun <T> stored(read: (String?) -> T, write: (T) -> String?) = object : ReadWriteProperty<AppSettings, T> {
        private var loaded = false
        private var state by mutableStateOf<T?>(null)

        override fun getValue(thisRef: AppSettings, property: KProperty<*>): T {
            if (!loaded) {
                loaded = true
                state = read(storage[property.name])
            }
            @Suppress("UNCHECKED_CAST")
            return state as T
        }

        override fun setValue(thisRef: AppSettings, property: KProperty<*>, value: T) {
            loaded = true
            state = value
            storage[property.name] = write(value)
        }
    }
}
