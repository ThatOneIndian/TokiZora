import SwiftUI
import TokizoraCoreKit

/// Tasks and plans without a time yet.
struct TodoView: View {
    let openDraft: (ItemDraft) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        let items = store.unscheduled
        VStack(alignment: .leading, spacing: 0) {
            Text("To do").font(.editorial(.title)).foregroundStyle(theme.textPrimary).frame(minHeight: 44)
                .padding(.horizontal, 16).accessibilityAddTraits(.isHeader)
            if items.isEmpty {
                VStack(spacing: 6) {
                    Text("Nothing waiting").font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                    Text("Add “task Book tickets” or “tbd Dinner with Sam” with the + button.")
                        .font(.ui(15)).foregroundStyle(theme.textSecondary).multilineTextAlignment(.center)
                }
                .padding(32).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List {
                    section("Plans to decide", items.filter { $0.kind != .task })
                    section("Tasks", items.filter { $0.kind == .task })
                }
                .listStyle(.insetGrouped).scrollContentBackground(.hidden)
            }
        }
    }

    @ViewBuilder private func section(_ title: String, _ items: [CalendarItem]) -> some View {
        if !items.isEmpty {
            Section {
                ForEach(items) { row($0) }.listRowBackground(theme.elevated)
            } header: {
                Text(title).font(.ui(13, .semibold)).foregroundStyle(theme.textTertiary).textCase(nil)
            }
        }
    }

    private func row(_ item: CalendarItem) -> some View {
        HStack(spacing: 4) {
            if item.kind == .task {
                Button { store.toggleDone(item) } label: {
                    Image(systemName: item.isCompleted ? "checkmark.circle.fill" : "circle").font(.title3)
                        .foregroundStyle(item.isCompleted ? theme.goldText : theme.textTertiary).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.isCompleted ? "Mark \(item.shownTitle) not done" : "Mark \(item.shownTitle) done")
            }
            Button { openDraft(ItemDraft(item: item, isNew: false, viewZone: store.settings.viewZone)) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.shownTitle).font(.ui(16, .medium)).strikethrough(item.isCompleted)
                        .foregroundStyle(item.isCompleted ? theme.textTertiary : theme.textPrimary)
                    if !item.location.isEmpty { Text(item.location).font(.ui(13)).foregroundStyle(theme.textSecondary) }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain)
            if !item.isCompleted { Button("Schedule") {
                var draft = ItemDraft(item: item, isNew: false, viewZone: store.settings.viewZone)
                draft.setWhen(.fixed)
                openDraft(draft)
            }
            .font(.ui(14, .semibold)).foregroundStyle(theme.goldText).buttonStyle(.borderless).frame(minHeight: 44) }
        }
        .swipeActions { Button("Delete", role: .destructive) { store.remove(item) } }
    }
}
