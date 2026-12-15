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
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.core.RunLate
import java.time.Instant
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
    const val EXTRA_KEY = "key"
    const val EXTRA_LATE = "lateMin"
    private val LATE = listOf(15, 30)

    private val worker = Executors.newSingleThreadExecutor()

    data class Plan(val due: List<EventAlert>, val nextAt: Long?, val nextIsUrgent: Boolean = false)

    /**
     * `armedAt` is when the waiting alarm was set for. Once that passes (on time, or late because
     * the phone was off), alerts from then until now are due. An event added after its alert moment
     * is not announced.
     */
    fun plan(alerts: List<EventAlert>, armedAt: Long?, now: Long, snoozes: List<EventAlert> = emptyList()): Plan {
        val next = (alerts + snoozes).filter { it.fireAtMs > now }.minByOrNull { it.fireAtMs }
        return Plan(
            // A snooze is due even when its event has begun.
            due = (if (armedAt == null) emptyList() else alerts.filter { it.fireAtMs in armedAt..now && it.startMs >= now - 60_000 }) + snoozes.filter { it.fireAtMs <= now },
            nextAt = next?.fireAtMs,
            nextIsUrgent = next?.isUrgent == true,
        )
    }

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
        val engine = TokizoraApp.engine(app)
        val now = System.currentTimeMillis()
        val snoozes = Alarms.live(Alarms.read(storage)) { id -> engine.item(id)?.let { !it.isCompleted } == true }
        val plan = plan(engine.alerts(settings.viewZone, settings.alertLead, DAYS), storage[ARMED]?.toLongOrNull(), now, snoozes)
        // What rang is not snoozed any more; the rest waits.
        Alarms.write(storage, snoozes.filter { it.fireAtMs > now })
        plan.due.forEach { if (it.isUrgent) Alarms.ring(app, it) else show(app, it) }
        // Nothing soon: look again later, for events further ahead.
        val at = plan.nextAt ?: (now + RECHECK_MS)
        storage[ARMED] = at.toString()
        if (plan.nextAt != null && plan.nextIsUrgent) {
            // Shows as an alarm in the clock's corner and survives Doze.
            val show = PendingIntent.getActivity(app, 0, Intent(app, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, show), alarm)
        } else if (plan.nextAt != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms())) {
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
        Alarms.createChannel(context)
    }

    /** The clock time, not "in 35 minutes": the alert stays on screen long after it appears. */
    fun title(alert: EventAlert) = "${alert.title} · ${alert.startsAt}"

    fun body(alert: EventAlert): String =
        listOf(alert.leadText ?: if (alert.startMs - alert.fireAtMs > 60 * 60_000) "Coming up" else "Starting soon", alert.location).filter { it.isNotEmpty() }.joinToString(" · ")

    /** What the follow-up says: the core's own summary, or that nothing could be done. */
    fun lateText(late: RunLate?) = late?.summary ?: "That couldn’t be moved"

    /** A button on an alert: moves what may move, and the alert becomes the core's summary ("Moved 2 events 15 min later"). */
    fun runningLate(app: TokizoraApp, intent: Intent) {
        val key = intent.getStringExtra(EXTRA_KEY) ?: return
        val minutes = intent.getIntExtra(EXTRA_LATE, 0)
        val late = app.store.runLate(minutes, Instant.ofEpochMilli(intent.getLongExtra(EXTRA_START, 0)))
        val open = Intent(app, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val done = builder(app, lateText(late), if (late?.result == null) "Open Tokizora to change your day." else "Open Tokizora to undo.")
            .setContentIntent(PendingIntent.getActivity(app, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setSilent(true)
        post(app, key, done)
    }

    private fun show(app: Context, alert: EventAlert) {
        val open = Intent(app, MainActivity::class.java)
            .setData("tokizora:${alert.key}".toUri()) // Keeps each alert's intent separate.
            .putExtra(EXTRA_OCCURRENCE, alert.occurrenceId)
            .putExtra(EXTRA_START, alert.startMs)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notification = builder(app, title(alert), body(alert))
            .setContentIntent(PendingIntent.getActivity(app, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        for (minutes in LATE) {
            val late = Intent(app, AlertReceiver::class.java)
                .setData("tokizora:late/$minutes/${alert.key}".toUri())
                .putExtra(EXTRA_KEY, alert.key)
                .putExtra(EXTRA_START, alert.startMs)
                .putExtra(EXTRA_LATE, minutes)
            val press = PendingIntent.getBroadcast(app, 0, late, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            notification.addAction(0, "$minutes min late", press)
        }
        post(app, alert.key, notification)
    }

    private fun builder(app: Context, title: String, text: String) =
        NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.ic_star)
            .setColor(0xFFE8C87A.toInt())
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)

    @SuppressLint("MissingPermission") // Checked in the first line.
    private fun post(app: Context, key: String, notification: NotificationCompat.Builder) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(app).notify(key, 1, notification.build())
    }

    private const val ARMED = "alertArmedAt"
}

/** The alarm itself, and everything that cancels or moves it: restart, update, clock and zone changes. */
class AlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // Saving the change also sets the next alarm.
        if (intent.hasExtra(Alerts.EXTRA_LATE)) return Alerts.runningLate(context.applicationContext as TokizoraApp, intent)
        intent.getStringExtra(Alarms.EXTRA_ACTION)?.let { action ->
            val alert = Alarms.decode(intent.getStringExtra(Alarms.EXTRA_ALERT)) ?: return
            return Alarms.answer(context.applicationContext, TokizoraApp.storage(context), alert, action)
        }
        val pending = goAsync()
        // Its own alarm only makes the copy; everything else (restart, update, clock) also sets the alerts again.
        if (intent.action == BackupJob.ACTION) BackupJob.check(context) { pending.finish() }
        else Alerts.check(context) { BackupJob.check(context) { pending.finish() } }
    }
}
