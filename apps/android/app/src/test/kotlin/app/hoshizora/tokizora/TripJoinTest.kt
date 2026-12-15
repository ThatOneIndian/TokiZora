package app.hoshizora.tokizora

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.TripRole
import app.hoshizora.tokizora.ui.canJoin
import app.hoshizora.tokizora.ui.firstOpenDay
import app.hoshizora.tokizora.ui.joinChoices
import app.hoshizora.tokizora.ui.onTrip
import app.hoshizora.tokizora.ui.withTripRole
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TripJoinTest {
    private val zone = ZoneId.of("Asia/Tokyo")
    private val today = LocalDate.of(2026, 12, 14)
    private fun on(day: String, title: String = "Thing", id: String = title) = CalendarItem(id, title = title, timeMode = TimeMode.AllDay(day, day))

    @Test
    fun upcomingAndLastYearCanJoinOtherThingsCannot() {
        assertTrue(canJoin(on("2027-03-01"), "trip", today, zone))
        assertTrue(canJoin(on("2026-01-01"), "trip", today, zone))
        assertFalse(canJoin(on("2025-11-01"), "trip", today, zone))
        assertFalse(canJoin(on("2027-03-01").copy(tripId = "trip"), "trip", today, zone))
        assertFalse(canJoin(on("2027-03-01").copy(kind = ItemKind.Context), "trip", today, zone))
        assertFalse(canJoin(on("2027-03-01", "Holiday", "holidays:jp:x"), "trip", today, zone))
        assertFalse(canJoin(CalendarItem("u", title = "Someday", timeMode = TimeMode.Unscheduled), "trip", today, zone))
    }

    @Test
    fun choicesMatchTheTextAndComeSoonestFirst() {
        val items = listOf(on("2027-05-01", "Hotel in Kyoto"), on("2027-02-01", "Dentist"), on("2027-03-01", "Train to Kyoto"))
        assertEquals(listOf("Train to Kyoto", "Hotel in Kyoto"), joinChoices(items, "trip", today, zone, " kyoto ").map { it.title })
        assertEquals(listOf("Dentist", "Train to Kyoto", "Hotel in Kyoto"), joinChoices(items, "trip", today, zone, "").map { it.title })
    }

    @Test
    fun leavingATripTakesItsRoleAndZonesAlong() {
        val journey = on("2027-03-01").onTrip("trip").withTripRole(TripRole.Journey, zone)
        assertEquals(listOf("Asia/Tokyo", "Asia/Tokyo"), journey.zones)
        assertEquals(listOf("A", "B"), journey.copy(zones = listOf("A", "B")).withTripRole(TripRole.Journey, zone).zones)
        assertTrue(journey.withTripRole(TripRole.Stay, zone).zones.isEmpty())
        val off = journey.onTrip(null)
        assertEquals(Triple(null, null, emptyList<String>()), Triple(off.tripId, off.tripRole, off.zones))
    }

    @Test
    fun aNewThingStartsOnTheFirstEmptyDay() {
        fun day(date: String, n: Int, busy: Boolean) = TripPlan.Day(date, n, false, if (busy) listOf(TripPlan.Entry(on(date))) else emptyList())
        val plan = TripPlan(on("2027-03-01"), "2027-03-01", "2027-03-03", 10, false, listOf(day("2027-03-01", 1, true), day("2027-03-02", 2, false), day("2027-03-03", 3, false)), 1, 2)
        assertEquals("2027-03-02", firstOpenDay(plan))
        assertEquals("2027-03-01", firstOpenDay(plan.copy(days = plan.days.take(1))))
    }
}
