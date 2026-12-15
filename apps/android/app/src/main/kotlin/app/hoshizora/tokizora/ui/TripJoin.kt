package app.hoshizora.tokizora.ui

import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TripPlan
import app.hoshizora.tokizora.core.TripRole
import app.hoshizora.tokizora.core.firstDay
import app.hoshizora.tokizora.core.isOutside
import java.time.LocalDate
import java.time.ZoneId

/** Could [item] be put on the trip: dated and upcoming or from the last year, not a trip, not already here, not somebody else's. */
fun canJoin(item: CalendarItem, tripId: String, today: LocalDate, zone: ZoneId): Boolean {
    val day = item.firstDay(zone) ?: return false
    return item.kind != ItemKind.Context && item.tripId != tripId && !item.isOutside && day >= today.minusYears(1)
}

/** The ones that could join, matching [text] in their title or place, soonest first. */
fun joinChoices(items: List<CalendarItem>, tripId: String, today: LocalDate, zone: ZoneId, text: String): List<CalendarItem> {
    val query = text.trim()
    return items.filter { canJoin(it, tripId, today, zone) && (query.isEmpty() || it.title.contains(query, true) || it.location.contains(query, true)) }
        .sortedBy { it.firstDay(zone) }
}

/** Where a new thing for the trip starts: its first day with nothing on it, else its first day. */
fun firstOpenDay(plan: TripPlan): String = (plan.days.firstOrNull { it.entries.isEmpty() } ?: plan.days.first()).date

/** Takes the item off its trip, or puts it on one; what only makes sense on a trip goes with it. */
fun CalendarItem.onTrip(id: String?): CalendarItem = if (id == null) copy(tripId = null, tripRole = null, zones = emptyList()) else copy(tripId = id)

/** A journey has both zones or none are stored; it starts with the one on screen in each. */
fun CalendarItem.withTripRole(role: TripRole?, zone: ZoneId): CalendarItem =
    copy(tripRole = role, zones = if (role == TripRole.Journey) zones.takeIf { it.size == 2 } ?: listOf(zone.id, zone.id) else emptyList())
