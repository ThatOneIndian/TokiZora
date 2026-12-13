package app.hoshizora.tokizora.model

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.database.Cursor
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Instances
import android.util.Log
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.DeviceContent
import app.hoshizora.tokizora.core.Layer
import app.hoshizora.tokizora.core.TimeMode
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/** A calendar kept by the phone, such as a Google one. */
data class DeviceCalendar(val id: String, val name: String, val account: String, val colorHex: String)

class DeviceRead(val calendars: List<DeviceCalendar> = emptyList(), val content: DeviceContent = DeviceContent())

/**
 * The calendars of the phone's own calendar app, Google ones included, shown next to Tokizora's.
 * They are only read, and nothing of them is saved.
 */
object DeviceCalendars {
    fun isAllowed(context: Context) = context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    /** Everything from a year ago to two years ahead, now and after every change. */
    fun watch(context: Context, isOn: Boolean, hidden: Set<String>, today: LocalDate): Flow<DeviceRead> {
        if (!isOn || !isAllowed(context)) return flowOf(DeviceRead())
        return callbackFlow {
            val observer = object : ContentObserver(null) {
                override fun onChange(selfChange: Boolean) {
                    trySend(Unit)
                }
            }
            context.contentResolver.registerContentObserver(CalendarContract.CONTENT_URI, true, observer)
            send(Unit)
            awaitClose { context.contentResolver.unregisterContentObserver(observer) }
        }.conflate().map {
            val read = read(context, hidden, today.minusYears(1), today.plusYears(2))
            delay(500) // A sync reports many changes in a row.
            read
        }.flowOn(Dispatchers.IO)
    }

    fun read(context: Context, hidden: Set<String>, from: LocalDate, to: LocalDate): DeviceRead {
        if (!isAllowed(context)) return DeviceRead()
        return try {
            val calendars = query(context, Calendars.CONTENT_URI, CALENDARS, null) {
                DeviceCalendar(it.getLong(0).toString(), it.getString(1).orEmpty(), it.getString(2).orEmpty(), "#%06X".format(it.getInt(3) and 0xFFFFFF))
            }.sortedWith(compareBy({ it.account }, { it.name }))
            val shown = calendars.filter { it.id !in hidden }
            // The phone gives repeating events one by one here. All-day ones are in UTC, so a day more on both sides.
            val range = Instances.CONTENT_URI.buildUpon()
            ContentUris.appendId(range, from.minusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
            ContentUris.appendId(range, to.plusDays(2).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
            val events = if (shown.isEmpty()) emptyList() else query(context, range.build(), EVENTS, "${Instances.CALENDAR_ID} IN (${shown.joinToString(",") { it.id }})") {
                // Called off, or declined.
                if (it.getInt(8) == Instances.STATUS_CANCELED && !it.isNull(8) || it.getInt(9) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED) null
                else item(it.getLong(0), it.getLong(1), it.getLong(2), it.getLong(3), it.getInt(4) == 1, it.getString(5), it.getString(6), it.getString(7))
            }
            DeviceRead(calendars, DeviceContent(shown.map { Layer(DeviceContent.PREFIX + it.id, it.name, it.colorHex) }, events.filterNotNull()))
        } catch (e: RuntimeException) {
            // Whatever another app's provider throws, Tokizora's own calendar still works.
            Log.w("Tokizora", "Phone calendars not read", e)
            DeviceRead()
        }
    }

    private val CALENDARS = arrayOf(Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_NAME, Calendars.CALENDAR_COLOR)
    private val EVENTS = arrayOf(
        Instances.EVENT_ID, Instances.CALENDAR_ID, Instances.BEGIN, Instances.END, Instances.ALL_DAY, Instances.TITLE,
        Instances.EVENT_LOCATION, Instances.DESCRIPTION, Instances.STATUS, Instances.SELF_ATTENDEE_STATUS,
    )

    private fun <T> query(context: Context, uri: android.net.Uri, columns: Array<String>, where: String?, row: (Cursor) -> T): List<T> =
        context.contentResolver.query(uri, columns, where, null, null)?.use { buildList { while (it.moveToNext()) add(row(it)) } }.orEmpty()

    fun item(event: Long, calendar: Long, begin: Long, end: Long, isAllDay: Boolean, title: String?, location: String?, notes: String?): CalendarItem {
        fun day(ms: Long) = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()
        fun moment(ms: Long) = Instant.ofEpochMilli(ms).truncatedTo(ChronoUnit.SECONDS).toString()
        return CalendarItem(
            // Enough to open it again, see `open`.
            "${DeviceContent.PREFIX}$event@$begin-$end", title = title.orEmpty(), location = location.orEmpty(), notes = notes.orEmpty(),
            // All-day events end at the midnight after their last day.
            timeMode = if (isAllDay) TimeMode.AllDay(day(begin), day(maxOf(begin, end - 1))) else TimeMode.FixedUtc(moment(begin), moment(maxOf(begin, end))),
            calendarId = DeviceContent.PREFIX + calendar,
        )
    }

    /** Opens an event in the phone's calendar app. False when no app can. */
    fun open(context: Context, id: String): Boolean {
        val (event, begin, end) = Regex("(\\d+)@(-?\\d+)-(-?\\d+)").matchEntire(id.removePrefix(DeviceContent.PREFIX))?.destructured ?: return false
        val view = Intent(Intent.ACTION_VIEW, ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, event.toLong()))
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin.toLong()).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end.toLong())
        return try {
            context.startActivity(view)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }
}
