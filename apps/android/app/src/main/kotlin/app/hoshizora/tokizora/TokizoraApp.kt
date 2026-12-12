package app.hoshizora.tokizora

import android.app.Application
import android.content.Context
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.PreferencesStorage
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Screens
import java.io.File

class TokizoraApp : Application() {
    /** Opened with the first screen; an alarm does not need it. */
    val store by lazy { CalendarStore(AppSettings(storage(this)), snapshotFile(this)) { Alerts.check(this) } }
    val screens = Screens()

    override fun onCreate() {
        super.onCreate()
        Alerts.createChannel(this)
    }

    companion object {
        fun storage(context: Context): SettingsStorage =
            PreferencesStorage(context.getSharedPreferences("settings", Context.MODE_PRIVATE))

        fun snapshotFile(context: Context) = SnapshotFile(File(context.filesDir, "tokizora.json"))
    }
}
