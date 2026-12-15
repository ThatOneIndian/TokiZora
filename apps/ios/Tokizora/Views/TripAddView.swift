import SwiftUI
import TokizoraCoreKit

/// "Add to this trip": a new item on the trip's first open day, or one that already exists, one tap each.
struct TripAddView: View {
    let id: String

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var draft: ItemDraft?

    var body: some View {
        let query = search.trimmingCharacters(in: .whitespaces)
        let found = store.tripCandidates(for: id).filter { query.isEmpty || $0.item.shownTitle.localizedCaseInsensitiveContains(query) }
        NavigationStack {
            List {
                Button { draft = newDraft() } label: {
                    Label("New…", systemImage: "plus").font(.ui(16, .semibold)).foregroundStyle(theme.goldText).frame(minHeight: 44)
                }
                .accessibilityIdentifier("trip-add-new").listRowBackground(theme.elevated)
                Section {
                    ForEach(found, id: \.item.id) { day, item in
                        Button { store.addToTrip(item, id) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.shownTitle).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary)
                                Text(CivilTime.title(day, "EEE d MMM yyyy")).font(.ui(13, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
                        }
                        .buttonStyle(.plain).accessibilityIdentifier("trip-candidate")
                        .accessibilityHint("Adds it to this trip")
                    }
                    if found.isEmpty { Text(query.isEmpty ? "Nothing else to add." : "Nothing found.").font(.ui(14)).foregroundStyle(theme.textTertiary) }
                } header: { Text("Already in your calendar").font(.ui(13, relativeTo: .caption)).textCase(nil) }
                .listRowBackground(theme.elevated)
            }
            .scrollContentBackground(.hidden).background(theme.sky)
            .searchable(text: $search, prompt: "Search").navigationTitle("Add to this trip").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.accessibilityIdentifier("trip-add-done") } }
        }
        .sheet(item: $draft) { EditorView(draft: $0).themed(theme) }
    }

    /// Ten in the morning on the first day with nothing planned (else the first day), on this trip.
    private func newDraft() -> ItemDraft? {
        guard let plan = store.tripPlan(id), let day = plan.days.first(where: \.entries.isEmpty) ?? plan.days.first else { return nil }
        let zone = store.settings.viewZone
        guard let start = CivilTime.parseLocal("\(day.date)T10:00:00", in: zone) else { return nil }
        var item = CalendarItem(id: Engine.newId(), timeMode: .fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(start.addingTimeInterval(3600))))
        item.tripId = id
        return ItemDraft(item: item, isNew: true, viewZone: zone)
    }
}
