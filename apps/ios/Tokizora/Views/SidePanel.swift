import SwiftUI
import TokizoraCoreKit

/// Beside the calendar on an iPad: a small month to move around with (not next to Month itself), what the
/// chosen day holds (not next to Day itself), and what waits for this week.
struct SidePanel: View {
    let openDraft: (ItemDraft) -> Void
    let openTrip: (String) -> Void
    let openDay: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    static let width = 320.0

    var body: some View {
        let mode = store.settings.calendarMode
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if mode != .month { SmallMonth(isWeekMarked: mode == .week).padding(.horizontal, 12) }
                if mode != .day { chosenDay }
                thisWeek
            }
            .padding(.top, 8).padding(.bottom, 24)
        }
        .frame(width: Self.width).background(theme.surface)
        .overlay(alignment: .leading) { theme.border.frame(width: 1) }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .contain).accessibilityIdentifier("side-panel")
    }

    private var chosenDay: some View {
        let date = store.selectedDay
        let days = store.range(from: date, to: date)?.days ?? []
        let rows: [AgendaList.Row] = AgendaList.blocks(days: days, today: date).flatMap { (block: AgendaList.Block) -> [AgendaList.Row] in
            if case let .day(_, rows) = block { rows } else { [] }
        }
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(AgendaList.heading(date, today: store.today)).font(.ui(15, .semibold)).monospacedDigit()
                    .foregroundStyle(date == store.today ? theme.goldText : theme.textPrimary)
                    .accessibilityAddTraits(.isHeader).accessibilityIdentifier("panel-day")
                Spacer(minLength: 8)
                Button("Open day") { openDay(date) }.font(.ui(14, .semibold)).foregroundStyle(theme.goldText).frame(minHeight: 44)
                    .accessibilityIdentifier("panel-open-day")
            }
            .padding(.horizontal, 16)
            ForEach(days.first?.dayNotes ?? []) { note in
                Text(note.text).font(.ui(13, relativeTo: .caption)).foregroundStyle(theme.textSecondary).padding(.horizontal, 16).padding(.bottom, 4)
                    .accessibilityLabel("Note: \(note.text)")
            }
            if rows.isEmpty { quiet("Nothing planned") }
            ForEach(rows) { AgendaRowView(row: $0, openDraft: openDraft, openTrip: openTrip) }
        }
    }

    private var thisWeek: some View {
        let tasks = store.taskBuckets.thisWeek
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("To do this week").font(.ui(15, .semibold)).foregroundStyle(theme.textPrimary).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Button { openDraft(TodoView.newTask(in: .week, zone: store.settings.viewZone)) } label: { Image(systemName: "plus").frame(width: 44, height: 44).contentShape(.rect) }
                    .foregroundStyle(theme.goldText).accessibilityLabel("Add to this week").accessibilityIdentifier("panel-add-task")
            }
            .padding(.leading, 16).padding(.trailing, 4)
            if tasks.isEmpty { quiet("Nothing waiting") }
            ForEach(tasks) { task($0) }
        }
    }

    private func task(_ item: CalendarItem) -> some View {
        HStack(spacing: 0) {
            if item.kind == .task {
                Button { store.toggleDone(item) } label: {
                    Image(systemName: item.isCompleted ? "checkmark.circle.fill" : "circle").font(.title3)
                        .foregroundStyle(item.isCompleted ? theme.goldText : theme.textTertiary).frame(width: 44, height: 44)
                }
                .buttonStyle(.plain).accessibilityLabel(item.isCompleted ? "Mark \(item.shownTitle) not done" : "Mark \(item.shownTitle) done")
            }
            Button { openDraft(store.draft(item)) } label: {
                Text(item.shownTitle).font(.ui(15, .medium)).strikethrough(item.isCompleted).lineLimit(2).multilineTextAlignment(.leading)
                    .foregroundStyle(item.isCompleted ? theme.textTertiary : theme.textPrimary)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain).padding(.leading, item.kind == .task ? 0 : 12).accessibilityIdentifier("panel-task")
        }
        .padding(.leading, 4).padding(.trailing, 16)
    }

    private func quiet(_ text: String) -> some View {
        Text(text).font(.ui(14)).foregroundStyle(theme.textTertiary).frame(minHeight: 36).padding(.horizontal, 16)
    }
}

/// A month of day numbers, shaded like Month. It follows the chosen day; its arrows only look around.
private struct SmallMonth: View {
    let isWeekMarked: Bool
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    /// The month looked at with the arrows; nil is the chosen day's.
    @State private var looked: String?

    var body: some View {
        let month = looked ?? CivilTime.month(store.selectedDay)
        let days = store.month(month)?.days ?? []
        let weeks = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
        let chosenWeek = CivilTime.weekStart(store.selectedDay, startingOn: store.weekStart)
        VStack(spacing: 2) {
            HStack(spacing: 0) {
                Text(CivilTime.title(month, "MMMM yyyy")).font(.editorial(.title2)).foregroundStyle(theme.textPrimary).lineLimit(1).minimumScaleFactor(0.7)
                    .padding(.leading, 4).accessibilityAddTraits(.isHeader).accessibilityIdentifier("small-month-title")
                Spacer(minLength: 0)
                arrow("chevron.left", "Look at the month before") { looked = CivilTime.month(month, adding: -1) }
                arrow("chevron.right", "Look at the month after") { looked = CivilTime.month(month, adding: 1) }
            }
            HStack(spacing: 0) {
                ForEach(weeks.first ?? [], id: \.date) { Text(CivilTime.title($0.date, "EEEEE")).font(.ui(12, .medium, relativeTo: .caption)).foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity) }
            }
            .accessibilityHidden(true)
            ForEach(weeks, id: \.first?.date) { week in
                HStack(spacing: 0) { ForEach(week) { dayButton($0, month: month) } }
                    .background(isWeekMarked && week.first?.date == chosenWeek ? theme.gold.opacity(0.10) : .clear, in: .rect(cornerRadius: 10))
            }
        }
        .onChange(of: store.selectedDay) { looked = nil }
    }

    private func arrow(_ image: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: image).frame(width: 44, height: 44).contentShape(.rect) }
            .foregroundStyle(theme.goldText).accessibilityLabel(label)
    }

    private func dayButton(_ day: ProjectedDay, month: String) -> some View {
        let (isChosen, isToday, isShaded) = (day.date == store.selectedDay, day.date == store.today, store.settings.shadeBusyDays)
        let words: [String?] = [CivilTime.title(day.date, "EEEE, MMMM d"), isToday ? "today" : nil, isShaded ? day.busyWord : nil]
        return Button { store.selectedDay = day.date } label: {
            Text(CivilTime.title(day.date, "d")).font(.ui(14, isChosen || isToday ? .semibold : .regular)).monospacedDigit()
                .foregroundStyle(isChosen || isToday ? theme.goldText : theme.textPrimary).lineLimit(1).fixedSize()
                .frame(width: 34, height: 34)
                .background(isChosen ? theme.gold.opacity(0.22) : isShaded ? theme.busyShade(day.busyLevel) : .clear, in: .circle)
                .overlay { if isToday { Circle().strokeBorder(theme.gold, lineWidth: 1.5) } }
                .frame(maxWidth: .infinity, minHeight: 40).contentShape(.rect)
                .opacity(day.date.prefix(7) == month.prefix(7) ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(words.compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(isChosen ? .isSelected : []).accessibilityIdentifier("small-month-\(day.date)")
    }
}
