import SwiftUI
import TokizoraCoreKit

/// Tasks and plans without a time yet.
struct TodoView: View {
    let openDraft: (ItemDraft) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    /// Which sections are folded; "Later" and the finished ones start folded.
    @State private var folded: Set<String> = ["Later", "Done earlier"]

    var body: some View {
        let items = store.unscheduled
        let buckets = store.taskBuckets
        let shown = Set((buckets.thisWeek + buckets.thisMonth + buckets.later + buckets.someday).map(\.id))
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
                    section("This week", buckets.thisWeek, canAdd: true, span: .week)
                    section("This month", buckets.thisMonth, canAdd: true, span: .month)
                    section("Later", buckets.later)
                    section("Someday", buckets.someday, canAdd: true, span: nil)
                    // Done ones from an earlier week or month leave the sections but stay findable.
                    section("Done earlier", items.filter { !shown.contains($0.id) })
                }
                .listStyle(.insetGrouped).scrollContentBackground(.hidden)
            }
        }
    }

    /// A section you can fold; `canAdd` puts a new to-do in it (Someday is a nil span).
    @ViewBuilder private func section(_ title: String, _ items: [CalendarItem], canAdd: Bool = false, span: Bucket.Span? = nil) -> some View {
        let isFolded = folded.contains(title)
        if !items.isEmpty || canAdd {
            Section {
                if !isFolded { ForEach(items) { row($0, in: title) }.listRowBackground(theme.elevated) }
            } header: {
                HStack(spacing: 0) {
                    Button { if isFolded { folded.remove(title) } else { folded.insert(title) } } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).rotationEffect(.degrees(isFolded ? 0 : 90))
                            Text(title).font(.ui(13, .semibold))
                            Text("\(items.count)").font(.ui(13)).monospacedDigit()
                        }
                        .foregroundStyle(theme.textTertiary).frame(minHeight: 44).contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityValue(isFolded ? "Folded" : "Open")
                    .accessibilityHint(isFolded ? "Shows the \(items.count) items" : "Hides the items")
                    .accessibilityIdentifier("todo-fold-\(title)")
                    Spacer()
                    if canAdd {
                        Button { openDraft(Self.newTask(in: span, zone: store.settings.viewZone)) } label: { Image(systemName: "plus").frame(width: 44, height: 44).contentShape(.rect) }
                            .foregroundStyle(theme.goldText).accessibilityLabel("Add to \(title.lowercased())").accessibilityIdentifier("todo-add-\(title)")
                    }
                }
                .textCase(nil)
            }
        }
    }

    static func newTask(in span: Bucket.Span?, zone: TimeZone) -> ItemDraft {
        var item = CalendarItem(id: Engine.newId(), kind: .task, title: "", timeMode: .unscheduled)
        item.bucket = span.map { Bucket(span: $0, from: CivilTime.day(.now, in: zone)) }
        return ItemDraft(item: item, isNew: true, viewZone: zone)
    }

    private func row(_ item: CalendarItem, in section: String) -> some View {
        let moves: [(String, Bucket.Span?)] = [("This week", .week), ("This month", .month), ("Someday", nil)].filter { $0.0 != section }
        return rowBody(item)
            .contextMenu { if !item.isCompleted { ForEach(moves, id: \.0) { name, span in Button("Move to \(name)") { store.setBucket(item, span) } } } }
            .accessibilityActions { if !item.isCompleted { ForEach(moves, id: \.0) { name, span in Button("Move to \(name)") { store.setBucket(item, span) } } } }
    }

    private func rowBody(_ item: CalendarItem) -> some View {
        HStack(spacing: 4) {
            if item.kind == .task {
                Button { store.toggleDone(item) } label: {
                    Image(systemName: item.isCompleted ? "checkmark.circle.fill" : "circle").font(.title3)
                        .foregroundStyle(item.isCompleted ? theme.goldText : theme.textTertiary).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.isCompleted ? "Mark \(item.shownTitle) not done" : "Mark \(item.shownTitle) done")
            }
            // At the largest sizes "Schedule" goes under the title rather than breaking in the middle of the word.
            VStack(alignment: .leading, spacing: 0) {
                Button { openDraft(store.draft(item)) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.shownTitle).font(.ui(16, .medium)).strikethrough(item.isCompleted)
                            .foregroundStyle(item.isCompleted ? theme.textTertiary : theme.textPrimary)
                        if !item.location.isEmpty { Text(item.location).font(.ui(13)).foregroundStyle(theme.textSecondary) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
                }
                .buttonStyle(.plain)
                if textSize.isAccessibilitySize { schedule(item) }
            }
            if !textSize.isAccessibilitySize { schedule(item) }
        }
        .swipeActions { Button("Delete", role: .destructive) { store.remove(item) } }
    }

    @ViewBuilder private func schedule(_ item: CalendarItem) -> some View {
        if !item.isCompleted {
            Button("Schedule") {
                var draft = store.draft(item)
                draft.setWhen(.fixed)
                openDraft(draft)
            }
            .font(.ui(14, .semibold)).foregroundStyle(theme.goldText).buttonStyle(.borderless).fixedSize().frame(minHeight: 44)
        }
    }
}
