import SwiftUI
import TokizoraCoreKit

/// The events found in a picture: a tick each, an Edit each, and one button that adds the ticked ones as a single undo step.
struct FlyerResultsView: View {
    struct Row: Identifiable {
        var item: CalendarItem
        var isOn = true
        var id: String { item.id }
    }

    @State var rows: [Row]
    let finished: () -> Void
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss
    @State private var editing: ItemDraft?

    init(drafts: [CalendarItem], finished: @escaping () -> Void) {
        _rows = State(initialValue: drafts.map { Row(item: $0) })
        self.finished = finished
    }

    var body: some View {
        let chosen = rows.filter(\.isOn)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("From the picture").font(.ui(18, .semibold, relativeTo: .headline)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { dismiss() }.font(.ui(16)).frame(minHeight: 44)
                }
                if rows.isEmpty {
                    Text("No date found in this picture.").font(.ui(16)).foregroundStyle(theme.textSecondary).frame(minHeight: 44, alignment: .leading)
                        .accessibilityIdentifier("scan-none")
                } else {
                    ForEach($rows) { $row in
                        HStack(alignment: .top, spacing: 4) {
                            Button { row.isOn.toggle() } label: {
                                Image(systemName: row.isOn ? "checkmark.circle.fill" : "circle").font(.title3).frame(width: 44, height: 44)
                                    .foregroundStyle(row.isOn ? theme.goldText : theme.textTertiary)
                            }
                            .accessibilityLabel(row.isOn ? "Don’t add \(row.item.shownTitle)" : "Add \(row.item.shownTitle)").accessibilityIdentifier("scan-tick")
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.item.shownTitle).font(.ui(17, .semibold)).foregroundStyle(theme.textPrimary)
                                Text(row.item.whenText(in: store.settings.viewZone, store.locale)).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textSecondary)
                                if !row.item.location.isEmpty { Text(row.item.location).font(.ui(14)).foregroundStyle(theme.textSecondary) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 10)
                            Button("Edit") { editing = ItemDraft(item: row.item, isNew: true, viewZone: store.settings.viewZone) }
                                .font(.ui(15)).foregroundStyle(theme.goldText).frame(minWidth: 44, minHeight: 44).accessibilityIdentifier("scan-edit")
                        }
                        .padding(.trailing, 8).background(theme.surface, in: .rect(cornerRadius: 12))
                        .accessibilityElement(children: .contain)
                    }
                    Button {
                        guard store.add(chosen.map(\.item)) else { return }
                        if let day = chosen.first?.item.firstDay(in: store.settings.viewZone) { store.selectedDay = day }
                        finished()
                    } label: {
                        Text(chosen.count == 1 ? "Add 1 event" : "Add \(chosen.count) events").font(.ui(17, .semibold)).frame(maxWidth: .infinity, minHeight: 50)
                            .background(theme.gold, in: .rect(cornerRadius: 14)).foregroundStyle(theme.isDark ? theme.sky : .white)
                    }
                    .disabled(chosen.isEmpty).opacity(chosen.isEmpty ? 0.45 : 1).accessibilityIdentifier("scan-add")
                    Text("Nothing is added until you tap this.").font(.ui(13)).foregroundStyle(theme.textSecondary)
                }
            }
            .padding(20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.medium, .large])
        .sheet(item: $editing) { draft in
            EditorView(draft: draft) { edited in
                if let at = rows.firstIndex(where: { $0.id == edited.id }) { rows[at].item = edited }
            }
            .themed(theme)
        }
    }
}
