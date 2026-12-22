package app.hoshizora.tokizora

import android.app.Application
import android.content.Context
import app.hoshizora.tokizora.cloud.Account
import app.hoshizora.tokizora.cloud.SupabaseServer
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.BackupJob
import app.hoshizora.tokizora.model.BackupState
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CloudSync
import app.hoshizora.tokizora.model.DeviceLocales
import app.hoshizora.tokizora.model.PreferencesStorage
import app.hoshizora.tokizora.model.SettingsStorage
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.ui.Screens
import java.io.File
import kotlinx.coroutines.MainScope

class TokizoraApp : Application() {
    /** Opened with the first screen, or by a button on an alert; an alarm does not need it. */
    val store by lazy {
        CalendarStore(AppSettings(storage(this)), snapshotFile(this), { DeviceLocales.read(this) }, backup = backupState, onBigImport = { BackupJob.check(this, force = true) }) { onSaved() }
    }

    private var openSync: CloudSync? = null

    /** The account and its sync. Opened with the first screen. */
    val sync by lazy {
        val account = Account(PreferencesStorage(getSharedPreferences("account", Context.MODE_PRIVATE)))
        CloudSync(store, account, SupabaseServer(account), MainScope()).also { openSync = it }
    }

    /** One for the whole app: a copy made while no screen is open shows up in Settings. */
    val backupState by lazy { BackupState(storage(this)) }
    val screens = Screens { store.settings.calendarView }

    override fun onCreate() {
        super.onCreate()
        Alerts.createChannel(this)
    }

    private fun onSaved() {
        Alerts.check(this)
        AgendaWidget.refresh(this)
        openSync?.edited()
    }

    companion object {
        fun storage(context: Context): SettingsStorage =
            PreferencesStorage(context.getSharedPreferences("settings", Context.MODE_PRIVATE))

        /** The saved calendar, for work while no screen is open (widgets, alerts). */
        fun engine(context: Context): Engine =
            (snapshotFile(context).read()?.let(Engine::fromSnapshot) ?: Engine()).also { it.setDeviceLocale(DeviceLocales.read(context)) }

        fun snapshotFile(context: Context) = SnapshotFile(File(context.filesDir, "tokizora.json"))
    }
}
