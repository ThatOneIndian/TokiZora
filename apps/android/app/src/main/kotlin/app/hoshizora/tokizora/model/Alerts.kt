package app.hoshizora.tokizora.model

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import app.hoshizora.tokizora.MainActivity
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.TokizoraApp
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EventAlert
import java.util.concurrent.Executors

/**
 * Event alerts. Android runs our code when an alarm goes off, so only the next alert is ever set:
 * when it fires, the calendar is read again, what is due is shown, and the following one is set.
 * Nothing can go stale, and there is no limit on how many are waiting.
 */
object Alerts {
    private const val CHANNEL = "events"
    private const val DAYS = 60
    private const val RECHECK_MS = 30L * 24 * 60 * 60 * 1000
    const val EXTRA_OCCURRENCE = "occurrenceId"
    const val EXTRA_START = "startMs"

    private val worker = Executors.newSingleThreadExecutor()

    data class Plan(val due: List<EventAlert>, val nextAt: Long?)

    /**
     * `armedAt` is when the waiting alarm was set for. Once that passes (on time, or late because
     * the phone was off), alerts from then until now are due. An event added after its alert moment
     * is not announced.
     */
    fun plan(alerts: List<EventAlert>, armedAt: Long?, now: Long) = Plan(
        due = if (armedAt == null) emptyList() else alerts.filter { it.fireAtMs in armedAt..now && it.startMs >= now - 60_000 },
        nextAt = alerts.filter { it.fireAtMs > now }.minOfOrNull { it.fireAtMs },
    )

    /** Shows what is due and sets the next alarm. Safe to call any time, from anywhere. */
    fun check(context: Context, done: () -> Unit = {}) {
        val app = context.applicationContext
        worker.execute {
            try {
                run(app)
            } catch (e: Exception) {
                // For example a full disk or a damaged file; the app itself reports those.
                Log.w("Tokizora", "Alerts not updated", e)
            } finally {
                done()
            }
        }
    }

    private fun run(app: Context) {
        val storage = TokizoraApp.storage(app)
        val settings = AppSettings(storage)
        val alarm = PendingIntent.getBroadcast(app, 0, Intent(app, AlertReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val manager = app.getSystemService(AlarmManager::class.java)
        if (!settings.alertsOn) {
            manager.cancel(alarm)
            storage[ARMED] = null
            return
        }
        val engine = TokizoraApp.snapshotFile(app).read()?.let(Engine::fromSnapshot) ?: Engine()
        val now = System.currentTimeMillis()
        val plan = plan(engine.alerts(settings.viewZone, settings.alertLead, DAYS), storage[ARMED]?.toLongOrNull(), now)
        plan.due.forEach { show(app, it) }
        // Nothing soon: look again later, for events further ahead.
        val at = plan.nextAt ?: (now + RECHECK_MS)
        storage[ARMED] = at.toString()
        if (plan.nextAt != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms())) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
        }
    }

    fun isAllowed(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        context.getSystemService(NotificationManager::class.java).getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    fun createChannel(context: Context) {
        val channel = NotificationChannel(CHANNEL, "Event alerts", NotificationManager.IMPORTANCE_HIGH)
        channel.description = "When to get ready, leave or join"
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    /** The clock time, not "in 35 minutes": the alert stays on screen long after it appears. */
    fun title(alert: EventAlert) = "${alert.title} · ${alert.startsAt}"

    fun body(alert: EventAlert): String =
        listOf(alert.leadText ?: "Starting soon", alert.location).filter { it.isNotEmpty() }.joinToString(" · ")

    @SuppressLint("MissingPermission") // Checked in the first line.
    private fun show(app: Context, alert: EventAlert) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = Intent(app, MainActivity::class.java)
            .setData("tokizora:${alert.key}".toUri()) // Keeps each alert's intent separate.
            .putExtra(EXTRA_OCCURRENCE, alert.occurrenceId)
            .putExtra(EXTRA_START, alert.startMs)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val text = body(alert)
        val notification = NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.ic_star)
            .setColor(0xFFE8C87A.toInt())
            .setContentTitle(title(alert))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(app, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build()
        NotificationManagerCompat.from(app).notify(alert.key, 1, notification)
    }

    private const val ARMED = "alertArmedAt"
}

/** The alarm itself, and everything that cancels or moves it: restart, update, clock and zone changes. */
class AlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Alerts.check(context) { pending.finish() }
    }
}
