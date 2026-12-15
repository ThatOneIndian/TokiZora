import SwiftUI
import TokizoraCoreKit

/// What was deleted in the last thirty days: bring it back, or delete it for good.
struct TrashView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    /// `nil` asks about everything.
    @State private var deleting: Deletion?

    private struct Deletion: Identifiable {
        var line: TrashLine?
        var id: String { line?.id ?? "all" }
    }

    var body: some View {
        let lines = store.trash
        Group {
            if lines.isEmpty {
                VStack(spacing: 6) {
                    Text("Trash is empty").font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                    Text("Deleted items wait here for 30 days.").font(.ui(15)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                }
                .padding(32).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List {
                    Section {
                        ForEach(lines) { line in row(line) }.listRowBackground(theme.elevated)
                    } footer: { FormNote("Kept for 30 days") }
                    Section {
                        Button("Empty trash", role: .destructive) { deleting = Deletion() }.frame(minHeight: 44)
                            .accessibilityIdentifier("trash-empty")
                    }
                    .listRowBackground(theme.elevated)
                }
            }
        }
        .font(.ui(16)).foregroundStyle(theme.textPrimary)
        .scrollContentBackground(.hidden).background(theme.sky)
        .safeAreaInset(edge: .bottom) { ToastView().padding(.horizontal, 16).padding(.bottom, 10) }
        .navigationTitle("Trash").navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(deleting?.line == nil ? "Empty the trash?" : "Delete “\(deleting?.line?.title ?? "")” for good?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { deletion in
            Button(deletion.line == nil ? "Empty trash" : "Delete for good", role: .destructive) { store.purgeTrash(deletion.line) }
        } message: { _ in Text("This can’t be undone.") }
    }

    private func row(_ line: TrashLine) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(line.title.isEmpty ? "Untitled" : line.title).font(.ui(16, .medium))
            Text("\(Self.kind(line.kind)) · Deleted \(deletedOn(line)) · \(line.daysLeft) \(line.daysLeft == 1 ? "day" : "days") left")
                .font(.ui(13)).monospacedDigit().foregroundStyle(theme.textSecondary)
            HStack(spacing: 20) {
                Button { store.restoreFromTrash(line) } label: { Text("Restore").foregroundStyle(theme.goldText).frame(minHeight: 44).contentShape(.rect) }
                    .accessibilityLabel("Restore \(line.title)").accessibilityIdentifier("trash-restore")
                Button(role: .destructive) { deleting = Deletion(line: line) } label: { Text("Delete for good").frame(minHeight: 44).contentShape(.rect) }
                    .accessibilityLabel("Delete \(line.title) for good").accessibilityIdentifier("trash-delete")
            }
            .font(.ui(14, .semibold)).buttonStyle(.borderless)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
    }

    private func deletedOn(_ line: TrashLine) -> String {
        let date = Date(timeIntervalSince1970: Double(line.deletedMs) / 1000)
        return CivilTime.title(CivilTime.day(date, in: store.settings.viewZone), "d MMM")
    }

    static func kind(_ kind: TrashLine.Kind) -> String {
        switch kind {
        case .item: "Item"
        case .series: "Repeating item"
        case .occurrence: "One of a series"
        case .following: "Series from a day on"
        case .calendar: "Calendar"
        case .dayNote: "Note"
        }
    }
}
