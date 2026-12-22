import SwiftUI
import TokizoraCoreKit

/// What is coming, day by day from today, with the days that hold nothing folded into one line. More
/// days load as it is scrolled; pulling down brings in earlier ones.
struct AgendaListView: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let openDay: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var blocks: [AgendaList.Block] = []
    /// The loaded days, in whole days from today.
    @State private var reach = -0...30
    @State private var hasLookedBack = false
    @State private var topId: String?
    @State private var notes: [String: [DayNote]] = [:]

    private static let batch = 30
    private static let limit = 400

    private struct Key: Equatable { var revision: Int, today: String, reach: ClosedRange<Int>, zone: String }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(blocks) { block in
                    view(block).id(block.id)
                        .onAppear { if block.id == blocks.first?.id, hasLookedBack { loadEarlier() } }
                        .onAppear { if block.id == blocks.last?.id { loadLater() } }
                }
            }
            .scrollTargetLayout()
            .padding(.bottom, 90)
        }
        .scrollPosition(id: $topId, anchor: .top)
        .refreshable { loadEarlier() }
        .onChange(of: Key(revision: store.revision, today: store.today, reach: reach, zone: store.settings.viewZone.identifier), initial: true) { rebuild() }
        .onChange(of: topId) { followScroll() }
        .onChange(of: store.selectedDay) { goTo(store.selectedDay) }
        .onAppear { goTo(store.selectedDay) }
        .accessibilityIdentifier("agenda-list")
    }

    private func day(_ offset: Int) -> String { CivilTime.addDays(store.today, offset) }

    private func rebuild() {
        let days = store.range(from: day(reach.lowerBound), to: day(reach.upperBound))?.days ?? []
        blocks = AgendaList.blocks(days: days, today: store.today)
        notes = Dictionary(uniqueKeysWithValues: days.filter { !$0.dayNotes.isEmpty }.map { ($0.date, $0.dayNotes) })
    }

    private func loadLater() { if reach.upperBound < Self.limit { reach = reach.lowerBound...reach.upperBound + Self.batch } }

    /// The days before arrive above; what is on screen stays where it is.
    private func loadEarlier() {
        hasLookedBack = true
        guard reach.lowerBound > -Self.limit else { return }
        let keep = topId
        reach = reach.lowerBound - Self.batch...reach.upperBound
        rebuild()
        topId = keep
    }

    /// The day at the top of the list is the selected one, unless the selected day is inside what is there.
    private func followScroll() {
        guard let block = blocks.first(where: { $0.id == topId }), !block.contains(store.selectedDay) else { return }
        store.selectedDay = block.firstDay
    }

    private func goTo(_ selected: String) {
        let offset = CivilTime.days(from: store.today, to: selected)
        if !reach.contains(offset) {
            hasLookedBack = hasLookedBack || offset < 0
            reach = min(reach.lowerBound, offset - 7)...max(reach.upperBound, offset + Self.batch)
            rebuild()
        }
        guard let target = blocks.first(where: { $0.contains(selected) }), !(blocks.first { $0.id == topId }?.contains(selected) ?? false) else { return }
        topId = target.id
    }

    // MARK: Blocks

    @ViewBuilder private func view(_ block: AgendaList.Block) -> some View {
        switch block {
        case let .day(date, rows):
            VStack(alignment: .leading, spacing: 0) {
                heading(date)
                ForEach(notes[date] ?? []) { note in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(systemName: "pencil").font(.ui(12, relativeTo: .caption)).accessibilityHidden(true)
                        Text(note.text).lineLimit(3)
                    }
                    .font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textSecondary).padding(.horizontal, 16).padding(.vertical, 4)
                    .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine).accessibilityLabel("Note: \(note.text)")
                }
                if rows.isEmpty, notes[date] == nil { quiet("Nothing planned") }
                ForEach(rows) { AgendaRowView(row: $0, openDraft: openDraft, openTrip: openTrip) }
            }
        case let .quiet(from, to):
            quiet(AgendaList.quietLine(from: from, to: to))
        }
    }

    private func heading(_ date: String) -> some View {
        let isToday = date == store.today
        return Button { openDay(date) } label: {
            Text(AgendaList.heading(date, today: store.today)).font(.ui(15, .semibold)).monospacedDigit()
                .foregroundStyle(isToday ? theme.goldText : theme.textPrimary)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
        }
        .buttonStyle(.plain).padding(.horizontal, 16).padding(.top, 6)
        .accessibilityLabel(CivilTime.title(date, "EEEE, MMMM d") + (isToday ? ", today" : "")).accessibilityHint("Shows this day")
        .accessibilityAddTraits(.isHeader).accessibilityIdentifier("agenda-heading")
    }

    private func quiet(_ text: String) -> some View {
        Text(text).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textTertiary)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).padding(.horizontal, 16)
            .accessibilityIdentifier("agenda-quiet")
    }
}

/// One item of a day, as Agenda and the iPad's side panel list it.
struct AgendaRowView: View {
    let row: AgendaList.Row
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 12))
        return Button { row.isTrip ? openTrip(row.item.id) : openDraft(store.draft(row.item)) } label: {
            HStack(spacing: 10) {
                row.color(theme).frame(width: 4).clipShape(.capsule).padding(.vertical, 4)
                layout {
                    Text(row.time).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textSecondary)
                        .frame(minWidth: textSize.isAccessibilitySize ? nil : store.locale.hour12 ? 72 : 52, alignment: .leading)
                    Text(row.title).font(.ui(16, .medium)).foregroundStyle(row.isDone ? theme.textTertiary : theme.textPrimary).strikethrough(row.isDone)
                        .lineLimit(textSize.isAccessibilitySize ? 4 : 2).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
        .accessibilityLabel("\(row.title), \(row.time == "All day" ? "all day" : row.time)")
        .accessibilityIdentifier("agenda-row")
    }
}
