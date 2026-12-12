package app.hoshizora.tokizora

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import app.hoshizora.tokizora.core.local
import app.hoshizora.tokizora.model.Alerts
import app.hoshizora.tokizora.ui.Root
import app.hoshizora.tokizora.ui.Tab
import app.hoshizora.tokizora.ui.theme
import java.time.Instant

class MainActivity : ComponentActivity() {
    private val app get() = application as TokizoraApp

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Not again after turning the phone, or when reopened from the recent apps list.
        val isRepeat = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (!isRepeat) openAlert(intent)
        setContent {
            val isDark = app.store.theme().isDark
            LaunchedEffect(isDark) {
                val style = if (isDark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(style, style)
            }
            Root(app.store, app.screens)
        }
    }

    override fun onResume() {
        super.onResume()
        // Android forgets alarms when an app is force-stopped.
        Alerts.check(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openAlert(intent)
    }

    /** Shows the event of a tapped alert. */
    private fun openAlert(intent: Intent) {
        val id = intent.getStringExtra(Alerts.EXTRA_OCCURRENCE) ?: return
        val start = Instant.ofEpochMilli(intent.getLongExtra(Alerts.EXTRA_START, 0))
        val (store, screens) = app.store to app.screens
        store.refreshToday()
        val event = store.occurrence(id, start)
        store.selectedDay = event?.let { java.time.LocalDate.parse(it.date) } ?: start.local(store.settings.viewZone).toLocalDate()
        screens.tab = Tab.Day
        // Never replace something being written.
        if (event != null && !screens.quickAdd && !screens.isDraftChanged) {
            screens.query = null
            screens.edit(event.item, store)
        }
    }
}
