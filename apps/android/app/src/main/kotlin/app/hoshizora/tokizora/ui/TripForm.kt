package app.hoshizora.tokizora.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TripRole
import app.hoshizora.tokizora.core.city
import app.hoshizora.tokizora.core.shownTitle
import app.hoshizora.tokizora.model.CalendarStore
import java.time.ZoneId

/** Which trip an item is on and what it is there; only when there are trips to choose from. */
@Composable
fun TripCard(item: CalendarItem, store: CalendarStore, edit: ((CalendarItem) -> CalendarItem) -> Unit, pickZone: (Int) -> Unit) {
    if (item.kind == ItemKind.Context) return
    val trips = remember(store.revision, item.tripId) { store.openTrips(item.tripId) }
    if (trips.isEmpty()) return
    val zone = store.settings.viewZone
    Card {
        Choice("Trip", listOf<Pair<String?, String>>(null to "None") + trips.map { it.id to it.shownTitle }, item.tripId) { id -> edit { it.onTrip(id) } }
        if (item.tripId != null) {
            val roles = listOf<Pair<TripRole?, String>>(null to "Neither", TripRole.Stay to TripRole.Stay.label, TripRole.Journey to TripRole.Journey.label)
            Choice("This is", roles, item.tripRole) { role -> edit { it.withTripRole(role, zone) } }
            if (item.tripRole == TripRole.Journey && item.zones.size == 2) {
                fun name(id: String) = runCatching { ZoneId.of(id).city }.getOrDefault(id)
                ValueRow("Leaves in", name(item.zones[0])) { pickZone(0) }
                ValueRow("Arrives in", name(item.zones[1])) { pickZone(1) }
            }
        }
    }
}
