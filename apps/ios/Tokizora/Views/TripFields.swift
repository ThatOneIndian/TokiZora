import SwiftUI
import TokizoraCoreKit

/// The trip rows of the item form: which trip, whether this is a stay or a journey, and a journey's two zones.
struct TripFields: View {
    @Binding var draft: ItemDraft
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        let trips = store.trips(including: draft.item.tripId)
        if !trips.isEmpty, draft.item.kind != .context {
            Picker("Trip", selection: $draft.item.tripId) {
                Text("None").tag(String?.none)
                ForEach(trips) { Text($0.shownTitle).tag(Optional($0.id)) }
            }
            .accessibilityIdentifier("editor-trip")
            if draft.item.tripId != nil {
                Picker("This is", selection: role) {
                    Text("Neither").tag(TripRole?.none)
                    Text("Stay").tag(Optional(TripRole.lodging))
                    Text("Journey").tag(Optional(TripRole.transit))
                }
                .accessibilityIdentifier("editor-trip-role")
                if draft.item.tripRole == .transit {
                    NavigationLink {
                        ZonePicker(title: "Leaves in", noneLabel: "My time zone", selection: zone(0))
                    } label: { LabeledContent("Leaves in", value: AppSettings.cityName(TimeZone(identifier: zones[0]) ?? draft.viewZone)) }
                        .accessibilityIdentifier("editor-zone-from")
                    NavigationLink {
                        ZonePicker(title: "Arrives in", noneLabel: "My time zone", selection: zone(1))
                    } label: { LabeledContent("Arrives in", value: AppSettings.cityName(TimeZone(identifier: zones[1]) ?? draft.viewZone)) }
                        .accessibilityIdentifier("editor-zone-to")
                }
            }
        }
    }

    /// Both zones, the view's own where none is chosen.
    private var zones: [String] {
        let own = draft.viewZone.identifier
        return draft.item.zones.count == 2 ? draft.item.zones : [own, own]
    }

    /// Only a journey has zones; they are kept as a pair or not at all.
    private var role: Binding<TripRole?> {
        Binding(get: { draft.item.tripRole }, set: { draft.item.tripRole = $0; if $0 != .transit { draft.item.zones = [] } })
    }

    private func zone(_ index: Int) -> Binding<String?> {
        Binding(get: { draft.item.zones.count == 2 ? draft.item.zones[index] : nil },
                set: { chosen in
                    var next = zones
                    next[index] = chosen ?? draft.viewZone.identifier
                    draft.item.zones = next == [draft.viewZone.identifier, draft.viewZone.identifier] ? [] : next
                })
    }
}
