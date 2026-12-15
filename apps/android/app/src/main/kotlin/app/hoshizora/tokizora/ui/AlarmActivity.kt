package app.hoshizora.tokizora.ui

import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import app.hoshizora.tokizora.TokizoraApp
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.model.Alarms

/**
 * What rings when an alarm-style alert is due and the phone is locked or idle: over the lock screen, with the
 * phone's alarm sound and a vibration, two big buttons, and silence after five minutes.
 */
class AlarmActivity : ComponentActivity() {
    private var ringtone: Ringtone? = null
    private val handler = Handler(Looper.getMainLooper())
    private var alert: EventAlert? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val alert = Alarms.decode(intent.getStringExtra(Alarms.EXTRA_ALERT)) ?: return finish()
        this.alert = alert
        val app = application as TokizoraApp
        // The activity owns the sound now: the loud notification (which insists) becomes a quiet one with the same buttons.
        Alarms.quiet(this, alert)
        Alarms.stopRinging = { runOnUiThread { stopSound(); finish() } }
        start()
        handler.postDelayed({
            stopSound()
            Alarms.missed(this, alert)
            finish()
        }, Alarms.RING_MS)
        val storage = TokizoraApp.storage(this)
        setContent {
            TokizoraTheme(app.store.theme()) {
                val theme = LocalTheme.current
                // The clock and icons up top follow the page: dark ones on the daylight page, light ones at night.
                SideEffect { WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = !theme.isDark }
                Column(
                    Modifier.fillMaxSize().background(theme.sky).systemBarsPadding().padding(24.dp),
                    Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
                ) {
                    Text("✦", style = ui(28, color = theme.goldText))
                    Text(alert.title, Modifier.testTag("alarm-title"), style = editorial(40, theme.textPrimary), textAlign = TextAlign.Center)
                    Text(alert.startsAt, style = ui(24, 600, theme.goldText))
                    if (alert.location.isNotEmpty()) Text(alert.location, style = ui(18, color = theme.textSecondary), textAlign = TextAlign.Center)
                    Column(Modifier.fillMaxWidth().padding(top = 32.dp), Arrangement.spacedBy(12.dp)) {
                        Button(
                            { Alarms.answer(this@AlarmActivity, storage, alert, Alarms.SNOOZE) }, Modifier.fillMaxWidth().heightIn(min = 72.dp).testTag("alarm-snooze"),
                            shape = RoundedCornerShape(18.dp), colors = ButtonDefaults.buttonColors(theme.gold, theme.onGold),
                        ) { Text("Snooze 5 min", style = ui(20, 600)) }
                        OutlinedButton(
                            { Alarms.answer(this@AlarmActivity, storage, alert, Alarms.DISMISS) }, Modifier.fillMaxWidth().heightIn(min = 72.dp).testTag("alarm-dismiss"),
                            shape = RoundedCornerShape(18.dp), border = BorderStroke(1.dp, theme.textSecondary),
                        ) { Text("Dismiss", style = ui(20, 600, theme.textPrimary)) }
                    }
                }
            }
        }
    }

    private fun start() {
        val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        ringtone = RingtoneManager.getRingtone(this, Alarms.alarmSound())?.apply {
            audioAttributes = attributes
            isLooping = true
            play()
        }
        getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 600, 600), 0), attributes)
    }

    private fun stopSound() {
        ringtone?.stop()
        getSystemService(Vibrator::class.java)?.cancel()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        stopSound()
        if (Alarms.stopRinging != null) Alarms.stopRinging = null
        super.onDestroy()
    }
}
