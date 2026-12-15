import SwiftUI
import TokizoraCoreKit

/// A trip as a plan by day, where things can be added to each one.
struct TripView: View {
    let id: String
    let openDay: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var draft: ItemDraft?
    @State private var isAdding = false
    @State private var sharing: SharedFile?

    var body: some View {
        let plan = store.tripPlan(id)
        NavigationStack {
            List {
                if let plan {
                    header(plan)
                    Button("Add to this trip") { isAdding = true }
                        .font(.ui(15, .semibold)).foregroundStyle(theme.goldText).frame(minHeight: 44)
                        .listRowBackground(Color.clear).listRowSeparator(.hidden).accessibilityIdentifier("trip-add-to")
                    ForEach(plan.days) { day($0) }
                    if !plan.outside.isEmpty { outside(plan.outside) }
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(theme.sky)
            .navigationTitle("Plan").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                if let plan {
                    ToolbarItemGroup(placement: .primaryAction) {
                        shareMenu
                        Button("Edit") { draft = store.draft(plan.item) }.accessibilityIdentifier("trip-edit")
                    }
                }
            }
        }
        .sheet(item: $draft) { EditorView(draft: $0).themed(theme) }
        .sheet(isPresented: $isAdding) { TripAddView(id: id).themed(theme) }
        .sheet(item: $sharing) { ShareSheet(url: $0.url) }
        .onChange(of: plan == nil, initial: true) { if plan == nil { dismiss() } } // Deleted from here.
    }

    private func header(_ plan: TripPlan) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(plan.item.shownTitle).font(.editorial(.largeTitle)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
            Text("\(CivilTime.title(plan.startDate, "EEE d MMM")) – \(CivilTime.title(plan.endDate, "EEE d MMM"))" + (store.countdownPhrase(plan.item).map { " · \($0)" } ?? ""))
                .foregroundStyle(theme.goldText)
            Text(plan.summary)
            if !plan.item.location.isEmpty { Text(plan.item.location) }
            if !plan.item.notes.isEmpty { Text(plan.item.notes) }
        }
        .font(.ui(15)).monospacedDigit().foregroundStyle(theme.textSecondary)
        .listRowBackground(Color.clear).listRowSeparator(.hidden)
        .accessibilityIdentifier("trip-header")
    }

    private func day(_ day: TripPlan.Day) -> some View {
        Section {
            // Where the night is spent: one thin line each.
            ForEach(day.stays) { stay in
                Button { draft = store.draft(stay) } label: {
                    Text("Stay · \(stay.shownTitle)").font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textSecondary).lineLimit(1)
                        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityIdentifier("trip-stay")
            }
            ForEach(day.entries) { entry in
                Button { draft = store.draft(entry.item) } label: { row(entry) }
                    .buttonStyle(.plain).accessibilityIdentifier("trip-entry")
            }
            if day.entries.isEmpty { Text("Nothing planned yet").font(.ui(14)).foregroundStyle(theme.textTertiary) }
        } header: {
            HStack(spacing: 8) {
                Button {
                    openDay(day.date)
                    dismiss()
                } label: {
                    HStack(spacing: 8) {
                        Text("Day \(day.number)").foregroundStyle(theme.textPrimary)
                        Text(CivilTime.title(day.date, "EEE d MMM") + (day.isToday ? " · Today" : "")).foregroundStyle(day.isToday ? theme.goldText : theme.textSecondary)
                    }
                    .frame(minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityHint("Shows this day on the calendar")
                Spacer(minLength: 0)
                Button { add(on: day.date) } label: { Text("Add").frame(minWidth: 44, minHeight: 44).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(theme.goldText)
                    .accessibilityLabel("Add something on day \(day.number)").accessibilityIdentifier("trip-add-\(day.number)")
            }
            .font(.ui(15, .semibold)).monospacedDigit().textCase(nil)
        }
        .listRowBackground(Color.clear).listRowSeparatorTint(theme.border)
    }

    /// Put on the trip but dated before or after its days.
    private func outside(_ entries: [TripPlan.Entry]) -> some View {
        Section {
            ForEach(entries) { entry in
                Button { draft = store.draft(entry.item) } label: { row(entry, dated: true) }
                    .buttonStyle(.plain).accessibilityIdentifier("trip-outside")
            }
        } header: { Text("Before and after").font(.ui(15, .semibold)).foregroundStyle(theme.textPrimary).textCase(nil) }
        .listRowBackground(Color.clear).listRowSeparatorTint(theme.border)
    }

    private var shareMenu: some View {
        Menu("Share") {
            Button("Copy as text") { if let text = store.tripText(id, .text) { UIPasteboard.general.string = text.text; store.toast = CalendarStore.Toast(text: "Copied.") } }
            Button("Save as text…") { save(.text) }
            Button("Save as Markdown…") { save(.markdown) }
        }
        .frame(minWidth: 44, minHeight: 44).accessibilityIdentifier("trip-share")
    }

    private func save(_ format: TripText.Format) {
        sharing = store.tripText(id, format).flatMap(store.tripFile).map(SharedFile.init)
    }

    private func row(_ entry: TripPlan.Entry, dated: Bool = false) -> some View {
        HStack(spacing: 12) {
            theme.accent(for: entry.item).frame(width: 4).clipShape(.capsule)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.item.shownTitle).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary).strikethrough(entry.item.isCompleted)
                Text((dated ? entry.until.map { CivilTime.title($0, "EEE d MMM") + " · " } ?? "" : "") + detail(entry, dated: dated)).font(.ui(13, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.textSecondary)
            }
            .lineLimit(2)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4).contentShape(.rect)
    }

    private func detail(_ entry: TripPlan.Entry, dated: Bool) -> String {
        var time = "All day"
        if let label = entry.zoneLabel { time = label } else if let start = entry.startLabel, let end = entry.endLabel { time = "\(start)–\(end)" }
        if !dated, let until = entry.until { time += ", until \(CivilTime.title(until, "EEE d MMM"))" }
        return [time, entry.item.location].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// Ten in the morning, ready to change.
    private func add(on day: String) {
        let zone = store.settings.viewZone
        guard let start = CivilTime.parseLocal("\(day)T10:00:00", in: zone) else { return }
        let time = TimeMode.fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(start.addingTimeInterval(3600)))
        draft = ItemDraft(item: CalendarItem(id: Engine.newId(), timeMode: time), isNew: true, viewZone: zone)
    }
}
