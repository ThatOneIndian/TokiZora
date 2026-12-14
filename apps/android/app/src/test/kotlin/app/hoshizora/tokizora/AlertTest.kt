package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.Buffers
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.Engine
import app.hoshizora.tokizora.core.EventAlert
import app.hoshizora.tokizora.core.TimeMode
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
}
