package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.model.Alarms
import app.hoshizora.tokizora.model.Alerts
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertTest {
    private val minute = 60_000L
    private val now = 1_000 * minute

    private fun alert(id: String, fire: Long, start: Long) =
        EventAlert("$id@$start", id, id, location = "", startsAt = "10:00", isFloating = false, fireAtMs = fire, startMs = start)

    private fun Alerts.Plan.ids() = due.map { it.occurrenceId }

    @Test
    fun theEngineSaysWhenToLeave() {
        // Noon: near midnight the alert would come the evening before and name the day too.
        val start = Instant.now().truncatedTo(ChronoUnit.DAYS).plus(36, ChronoUnit.HOURS)
        val engine = Engine()
        engine.create(
            CalendarItem(
                "dentist", title = "Dentist", location = "Main St", buffers = Buffers(prepMin = 10, travelMin = 20),
                timeMode = TimeMode.FixedUtc(start.toString(), start.plusSeconds(3600).toString()),
            ),
        )
        val alert = engine.alerts(ZoneId.of("UTC"), leadMin = 5, days = 2).single()
        assertEquals(35 * minute, alert.startMs - alert.fireAtMs)
        // After midnight UTC the label also names the day, so only the clock is compared.
        assertTrue(Alerts.title(alert).startsWith("Dentist · ") && Alerts.title(alert).endsWith(start.toString().substring(11, 16)))
        assertEquals("Time to leave soon · 20 min travel · Main St", Alerts.body(alert))
    }

    @Test
    fun eachAlertIsShownOnceThenTheNextIsSet() {
        val alerts = listOf(alert("a", now, now + 5 * minute), alert("b", now + minute, now + 6 * minute))
        val onTime = Alerts.plan(alerts, armedAt = now, now = now + 200)
        assertEquals(listOf("a"), onTime.ids())
        assertEquals(now + minute, onTime.nextAt)
        assertEquals(emptyList<String>(), Alerts.plan(alerts, onTime.nextAt, now + 300).ids())
    }

    @Test
    fun alertsMissedWhileThePhoneWasOffStillAppear() {
        val alerts = listOf(alert("a", now - 20 * minute, now + 5 * minute), alert("b", now - 10 * minute, now + 30 * minute))
        assertEquals(listOf("a", "b"), Alerts.plan(alerts, armedAt = now - 20 * minute, now = now).ids())
    }

    @Test
    fun anEventAddedAfterItsAlertMomentIsNotAnnounced() {
        val alerts = listOf(alert("late", now - minute, now + 4 * minute))
        assertEquals(emptyList<String>(), Alerts.plan(alerts, armedAt = now + 60 * minute, now = now).ids())
        val fresh = Alerts.plan(alerts, armedAt = null, now = now)
        assertEquals(emptyList<String>(), fresh.ids())
        assertNull(fresh.nextAt)
    }

    private fun urgent(id: String, fire: Long, start: Long) = alert(id, fire, start).copy(isUrgent = true)

    @Test
    fun theNextAlertSaysWhetherItMustBeExact() {
        val alerts = listOf(alert("a", now + minute, now + 5 * minute), urgent("b", now + 2 * minute, now + 6 * minute))
        assertEquals(false, Alerts.plan(alerts, now, now).nextIsUrgent)
        assertEquals(true, Alerts.plan(alerts, now, now + minute + 1).nextIsUrgent)
    }

    @Test
    fun aSnoozeRingsAgainFiveMinutesLaterEvenAfterTheEventBegan() {
        val ringing = urgent("a", now, now + minute)
        val snoozed = Alarms.snoozed(ringing, now + 2 * minute)
        assertEquals(now + 7 * minute, snoozed.fireAtMs)
        val waiting = Alerts.plan(emptyList(), now, now + 3 * minute, listOf(snoozed))
        assertEquals(emptyList<String>(), waiting.ids())
        assertEquals(now + 7 * minute, waiting.nextAt)
        assertEquals(true, waiting.nextIsUrgent)
        assertEquals(listOf("a"), Alerts.plan(emptyList(), now, now + 7 * minute, listOf(snoozed)).ids())
    }

    @Test
    fun deletingOrFinishingTheEventStopsItsSnooze() {
        val snoozes = listOf(urgent("a", now, now), urgent("b", now, now))
        assertEquals(listOf("b"), Alarms.live(snoozes) { it == "b" }.map { it.occurrenceId })
    }

    @Test
    fun anAlarmRingsForFiveMinutesAtMost() {
        assertTrue(Alarms.isRinging(now, now + 4 * minute + 59_000))
        assertEquals(false, Alarms.isRinging(now, now + 5 * minute))
    }

    @Test
    fun theFullScreenPermissionIsAskedOnceAndOnlyOnAndroid14() {
        assertTrue(Alarms.shouldAskFullScreen(34, canUse = false, wasAsked = false))
        assertEquals(false, Alarms.shouldAskFullScreen(34, canUse = true, wasAsked = false))
        assertEquals(false, Alarms.shouldAskFullScreen(34, canUse = false, wasAsked = true))
        assertEquals(false, Alarms.shouldAskFullScreen(33, canUse = false, wasAsked = false))
    }

    @Test
    fun snoozesSurviveInTheStorageAsTheyWere() {
        val storage = MapStorage()
        val a = urgent("a", now, now + minute)
        Alarms.write(storage, listOf(a))
        assertEquals(listOf(a), Alarms.read(storage))
        assertEquals(a, Alarms.decode(Alarms.encode(a)))
        Alarms.write(storage, emptyList())
        assertEquals(emptyList<EventAlert>(), Alarms.read(storage))
    }
}
