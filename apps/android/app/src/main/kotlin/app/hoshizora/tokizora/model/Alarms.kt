package app.hoshizora.tokizora.model

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.ui.AlarmActivity
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Alerts that ring like an alarm (`isUrgent`). The rules are plain functions; what rings is a full-screen
 * activity with the phone's alarm sound, or, while the phone is in use, a heads-up notification with the same
 * sound on its own channel. Only one of the two ever sounds.
 */
object Alarms {
    const val CHANNEL = "alarms"
    const val RING_MS = 5 * 60_000L
    const val SNOOZE_MS = 5 * 60_000L
    const val EXTRA_ALERT = "alarmAlert"
    const val EXTRA_ACTION = "alarmAction"
    const val SNOOZE = "snooze"
    const val DISMISS = "dismiss"
    private const val SNOOZED = "alarmSnoozed"
    private val json = Json { ignoreUnknownKeys = true }

    /** It rings for five minutes at most, then it is missed. */
    fun isRinging(startedMs: Long, now: Long) = now - startedMs < RING_MS

    /** The same alert again after the snooze. */
    fun snoozed(alert: EventAlert, now: Long) = alert.copy(fireAtMs = now + SNOOZE_MS)

    /** Snoozes worth keeping: the event is still there and not done. Deleting or finishing it stops them. */
    fun live(snoozes: List<EventAlert>, isOpen: (String) -> Boolean) = snoozes.filter { isOpen(it.occurrenceId) }

    /** The permission to open over the lock screen is asked about once, when the switch is first turned on, and only on Android 14 and later. */
    fun shouldAskFullScreen(sdk: Int, canUse: Boolean, wasAsked: Boolean) = sdk >= 34 && !canUse && !wasAsked

    fun read(storage: SettingsStorage): List<EventAlert> =
        storage[SNOOZED]?.let { runCatching { json.decodeFromString<List<EventAlert>>(it) }.getOrNull() }.orEmpty()

    fun write(storage: SettingsStorage, snoozes: List<EventAlert>) {
        storage[SNOOZED] = if (snoozes.isEmpty()) null else json.encodeToString(snoozes)
    }

    fun encode(alert: EventAlert) = json.encodeToString(alert)
    fun decode(text: String?): EventAlert? = text?.let { runCatching { json.decodeFromString<EventAlert>(it) }.getOrNull() }

    /** What the activity is showing, so that a button on the notification can stop it. */
    @Volatile var stopRinging: (() -> Unit)? = null

    fun createChannel(context: Context) {
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val channel = NotificationChannel(CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Alerts you chose to ring like an alarm"
            setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            enableVibration(true)
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    /** Rings: a full-screen notification that insists until answered and gives up after five minutes. */
    fun ring(app: Context, alert: EventAlert) {
        val screen = Intent(app, AlarmActivity::class.java).putExtra(EXTRA_ALERT, encode(alert)).setData("tokizora:alarm/${alert.key}".toUri())
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val builder = builder(app, alert, loud = true)
            .setFullScreenIntent(PendingIntent.getActivity(app, 0, screen, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT), true)
            .setContentIntent(PendingIntent.getActivity(app, 0, screen, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setTimeoutAfter(RING_MS)
        post(app, alert.key, builder) { it.flags = it.flags or android.app.Notification.FLAG_INSISTENT }
    }

    /** The activity owns the sound: the loud notification is replaced by a quiet one that keeps the buttons. */
    fun quiet(app: Context, alert: EventAlert, text: String? = null) {
        // Replacing is not enough: the system keeps playing the old one's insistent sound until it is cancelled.
        NotificationManagerCompat.from(app).cancel(alert.key, 1)
        val builder = builder(app, alert, loud = false).setSilent(true)
        if (text != null) builder.setContentText(text).setStyle(NotificationCompat.BigTextStyle().bigText(text)).clearActions().setOngoing(false)
        post(app, alert.key, builder)
    }

    fun missed(app: Context, alert: EventAlert) = quiet(app, alert, "Missed · ${Alerts.title(alert)}")

    private fun builder(app: Context, alert: EventAlert, loud: Boolean): NotificationCompat.Builder {
        fun action(name: String) = PendingIntent.getBroadcast(
            app, 0,
            Intent(app, AlertReceiver::class.java).setData("tokizora:$name/${alert.key}".toUri()).putExtra(EXTRA_ACTION, name).putExtra(EXTRA_ALERT, encode(alert)),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.ic_star).setColor(0xFFE8C87A.toInt())
            .setContentTitle(alert.title).setContentText(Alerts.body(alert).ifEmpty { alert.startsAt })
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(!loud)
            .addAction(0, "Snooze 5 min", action(SNOOZE))
            .addAction(0, "Dismiss", action(DISMISS))
    }

    @SuppressLint("MissingPermission") // Checked in the first line.
    private fun post(app: Context, key: String, builder: NotificationCompat.Builder, adjust: (android.app.Notification) -> Unit = {}) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(app).notify(key, 1, builder.build().also(adjust))
    }

    /** Snooze or Dismiss, from the notification or the activity: stops what rings, and snoozing sets one more alarm. */
    fun answer(app: Context, storage: SettingsStorage, alert: EventAlert, action: String, now: Long = System.currentTimeMillis()) {
        stopRinging?.invoke()
        NotificationManagerCompat.from(app).cancel(alert.key, 1)
        val others = read(storage).filter { it.key != alert.key }
        write(storage, if (action == SNOOZE) others + snoozed(alert, now) else others)
        // Sets the next alarm, the snooze included.
        Alerts.check(app)
    }

    fun alarmSound(): Uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
}
