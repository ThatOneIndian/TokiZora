package app.hoshizora.tokizora

import android.content.ContentResolver
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.core.content.IntentCompat
import app.hoshizora.tokizora.cloud.Account
import app.hoshizora.tokizora.core.DeviceContent
import app.hoshizora.tokizora.core.FindTimeOptions
import app.hoshizora.tokizora.core.HOLIDAY_PREFIX
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.model.AgendaWidget
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.model.FirstRun
import app.hoshizora.tokizora.model.Shortcuts
import app.hoshizora.tokizora.model.BackupJob
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Tab
import app.hoshizora.tokizora.ui.theme
import java.time.Instant
import java.time.LocalDate

class MainActivity : ComponentActivity() {
    private val app get() = application as TokizoraApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not again after turning the phone, or when reopened from the recent apps list.
        val isRepeat = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        // Decided before anything can be saved; marked as seen before it is shown.
        if (!isRepeat && FirstRun.take(this, TokizoraApp.storage(this), TokizoraApp.snapshotFile(this))) app.screens.setup = true
        if (!isRepeat) open(intent)
        setContent {
            val isDark = app.store.theme().isDark
            LaunchedEffect(isDark) {
                val style = if (isDark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(style, style)
            }
            Root(app.store, app.screens, app.sync)
        }
    }

    override fun onStart() {
        super.onStart()
        app.sync.listen()
    }

    override fun onResume() {
        super.onResume()
        // Android forgets alarms when an app is force-stopped.
        Alerts.check(this)
        // A week-old copy is made when the app opens, too.
        BackupJob.check(this)
    }

    override fun onStop() {
        super.onStop()
        app.sync.stopListening()
        // The theme or time zone may have changed in here.
        AgendaWidget.refresh(this)
        BackupJob.check(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    /** Everything that comes in from outside, on a cold start and while the app runs. */
    private fun open(intent: Intent) {
        val (store, screens) = app.store to app.screens
        when (intent.action) {
            Intent.ACTION_SEND -> {
                val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                val file = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                if (intent.type?.startsWith("text/plain") == true && !text.isNullOrBlank()) {
                    quickAdd(Shortcuts.quickAddText(text, intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()))
                } else offer(file)
            }
            Intent.ACTION_VIEW -> intent.data.let { if (it?.scheme == Account.SCHEME) app.sync.finish(it.toString()) else offer(it) }
            AgendaWidget.QUICK_ADD -> quickAdd("")
            Shortcuts.SHOW_TODAY -> ifFree {
                store.refreshToday()
                store.selectedDay = store.today
                screens.tab = Tab.Day
            }
            Shortcuts.FIND_TIME -> ifFree { screens.findTime = FindTimeOptions() }
            AgendaWidget.OPEN_ITEM -> openItem(intent)
            AgendaWidget.OPEN_DAY -> {
                store.selectedDay = openedDay(intent.getStringExtra(AgendaWidget.OPEN_DAY)) ?: return
                screens.tab = Tab.Day
                screens.close()
            }
            else -> openAlert(intent)
        }
    }

    /** Other apps' files only: a `file:` address could point at our own. */
    private fun offer(file: Uri?) {
        if (file != null) app.screens.offered = file.takeIf { it.scheme == ContentResolver.SCHEME_CONTENT && it.authority != "$packageName.files" }
    }

    private fun quickAdd(text: String) {
        // Quick Add already open has nothing to protect that its own field does not hold; a new text replaces it.
        if (app.screens.quickAdd != null) app.screens.quickAdd = text else ifFree { app.screens.quickAdd = text }
    }

    /** Whatever is open is put away first, unless something is being written: that stays, and the user is told. */
    private fun ifFree(then: () -> Unit) {
        if (app.screens.close()) then() else app.screens.note = "Finish what you are writing first."
    }

    /** Opens what a tap on the Countdown widget names: a trip as its plan, anything else in its form. */
    private fun openItem(intent: Intent) {
        val id = intent.getStringExtra(AgendaWidget.OPEN_ITEM) ?: return
        val day = openedDay(intent.getStringExtra(AgendaWidget.OPEN_DAY)) ?: return
        val (store, screens) = app.store to app.screens
        store.refreshToday()
        store.selectedDay = day
        screens.tab = Tab.Day
        if (!screens.close()) return
        val shown = store.range(day, day)?.days?.firstOrNull()?.let { d -> d.contextRibbons + d.allDayItems + d.timedItems.map { it.item } }
        (shown?.firstOrNull { it.id == id } ?: store.stored(id))?.let { screens.show(it, store) }
    }

    /** Shows the event of a tapped alert. */
    private fun openAlert(intent: Intent) {
        val id = intent.getStringExtra(Alerts.EXTRA_OCCURRENCE) ?: return
        val start = Instant.ofEpochMilli(intent.getLongExtra(Alerts.EXTRA_START, 0))
        val (store, screens) = app.store to app.screens
        store.refreshToday()
        val event = store.occurrence(id, start)
        store.selectedDay = event?.let { LocalDate.parse(it.date) } ?: start.local(store.settings.viewZone).toLocalDate()
        screens.tab = Tab.Day
        // Events of the phone's own calendar may not be read yet, but open by their id alone.
        if (id.startsWith(DeviceContent.PREFIX)) screens.deviceEvent = id
        else if (id.startsWith(HOLIDAY_PREFIX)) {
            val day = store.range(store.selectedDay, store.selectedDay)?.days?.firstOrNull()
            if (screens.close()) screens.holiday = day?.allDayItems?.firstOrNull { it.id == id }
        }
        else if (event != null && screens.close()) screens.edit(event.item, store)
    }
}

/** The day a widget tap names. Any app may send this intent, so one that does not read as a date is ignored. */
internal fun openedDay(extra: String?): LocalDate? = extra?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
