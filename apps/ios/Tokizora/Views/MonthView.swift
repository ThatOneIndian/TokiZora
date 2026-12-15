import SwiftUI
import TokizoraCoreKit

/// One month at a glance, in whole weeks. Cells show real titles, never dots.
struct MonthView: View {
    let openDay: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @ScaledMetric(relativeTo: .caption2) private var line = 20

    var body: some View {
        let month = CivilTime.month(store.selectedDay)
        // One question for the whole grid; the engine starts the weeks where the user wants them.
        let days = store.month(month)?.days ?? []
        let weeks = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                stepButton("chevron.left", "Previous month", month, -1)
                Spacer(minLength: 4)
                stepButton("chevron.right", "Next month", month, 1)
            }
            .foregroundStyle(theme.goldText).padding(.horizontal, 12)
            HStack(spacing: 0) {
                ForEach(weeks.first ?? [], id: \.date) { day in
                    Text(CivilTime.title(day.date, "EEE")).font(.ui(12, .medium, relativeTo: .caption))
                        .foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity)
                }
            }
            // One element that says in which order the weeks run; the days speak for themselves.
            .padding(.bottom, 6).accessibilityElement(children: .ignore).accessibilityLabel("Weekdays")
            .accessibilityValue(weeks.first.map { $0.map { CivilTime.title($0.date, "EEEE") }.joined(separator: ", ") } ?? "")
            .accessibilityIdentifier("month-weekdays")
            if !weeks.isEmpty {
                GeometryReader { geo in
                    // The weeks share the screen; busy ones may need more, then the month scrolls.
                    let height = max(geo.size.height / Double(max(weeks.count, 1)), 96)
                    ScrollView {
                        VStack(spacing: 0) { ForEach(weeks, id: \.first?.date) { weekRow($0, month: month, height: height) } }
                    }
                }
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    /// The month before or after, named, so that a step is never a guess.
    private func stepButton(_ image: String, _ label: String, _ month: String, _ delta: Int) -> some View {
        let name = CivilTime.title(CivilTime.month(month, adding: delta), "MMMM")
        return Button { store.selectedDay = CivilTime.month(month, adding: delta) } label: {
            HStack(spacing: 6) {
                if delta < 0 { Image(systemName: image) }
                Text(name).font(.ui(14, .medium)).lineLimit(1)
                if delta > 0 { Image(systemName: image) }
            }
            .padding(.horizontal, 8).frame(minWidth: 44, minHeight: 44).contentShape(.rect)
        }
        .accessibilityLabel(label)
    }

    private func weekRow(_ days: [ProjectedDay], month: String, height: Double) -> some View {
        var seen = Set<String>()
        let ribbons = days.flatMap(\.contextRibbons).filter { seen.insert($0.id).inserted }
        // What is left of the row after its ribbons, the day number and the "+2" line.
        let room = height - 4 - Double(ribbons.count) * 20 - 26 - 16
        return VStack(spacing: 2) {
            ForEach(ribbons) { ribbon in
                let covered = days.indices.filter { days[$0].contextRibbons.contains { $0.id == ribbon.id } }
                ribbonBar(ribbon, from: covered.first ?? 0, to: covered.last ?? 0)
            }
            HStack(alignment: .top, spacing: 0) { ForEach(days) { dayCell($0, isOutside: $0.date.prefix(7) != month.prefix(7), visible: max(2, Int(room / line)), height: room + 42) } }
        }
        .padding(.top, 4)
        .frame(minHeight: height, alignment: .top)
        .overlay(alignment: .top) { theme.border.frame(height: 1) }
    }

    private func ribbonBar(_ ribbon: CalendarItem, from: Int, to: Int) -> some View {
        GeometryReader { geo in
            let cell = geo.size.width / 7
            Text("✦ \(ribbon.shownTitle)" + (store.countdownPhrase(ribbon).map { " · \($0)" } ?? "")).font(.ui(11, .medium, relativeTo: .caption2)).lineLimit(1).foregroundStyle(theme.goldText)
                .padding(.horizontal, 6).frame(width: cell * Double(to - from + 1) - 4, height: 18, alignment: .leading)
                .background(theme.gold.opacity(0.16), in: .rect(cornerRadius: 5))
                .offset(x: cell * Double(from) + 2)
        }
        .frame(height: 18).accessibilityHidden(true)
    }

    private func dayCell(_ day: ProjectedDay, isOutside: Bool, visible: Int, height: Double) -> some View {
        let entries = day.allDayItems.map { (id: $0.id, title: $0.markedTitle, spoken: $0.spokenTitle, color: theme.accent(for: $0)) }
            + day.timedItems.map { (id: $0.occurrenceId, title: $0.busyOnly ? "Busy" : $0.item.markedTitle, spoken: $0.busyOnly ? "Busy" : $0.item.spokenTitle, color: theme.accent(for: $0)) }
        let isToday = day.date == store.today
        let spoken = day.contextRibbons.map(\.shownTitle) + entries.map(\.spoken)
        let level = store.settings.shadeBusyDays ? day.busyLevel : 0
        let busy = store.settings.shadeBusyDays ? day.busyWord : nil
        // Only the four named phases get a moon here, and it says its name.
        let phase = store.sky(day.date).flatMap { $0.moon.phase.isPrincipal ? $0 : nil }
        return Button { openDay(day.date) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(CivilTime.title(day.date, "d")).font(.ui(14, isToday ? .bold : .regular)).monospacedDigit()
                    .foregroundStyle(isToday ? theme.goldText : theme.textSecondary)
                    .frame(maxWidth: .infinity).frame(height: 24)
                    .overlay(alignment: .trailing) { if let phase { MoonView(moon: phase.moon, isSouthern: store.skyIsSouthern, size: 11).padding(.trailing, 1) } }
                    .background { if isToday { Circle().strokeBorder(theme.gold, lineWidth: 1.5) } }
                ForEach(entries.prefix(visible), id: \.id) { entry in
                    Text(entry.title).font(.ui(11, .medium, relativeTo: .caption2)).lineLimit(1).truncationMode(.tail)
                        .foregroundStyle(theme.textPrimary).padding(.leading, 5).padding(.trailing, 1)
                        .frame(maxWidth: .infinity, minHeight: 18, alignment: .leading)
                        .background(entry.color.opacity(theme.isDark ? 0.22 : 0.16))
                        .overlay(alignment: .leading) { entry.color.frame(width: 2) }
                        .clipShape(.rect(cornerRadius: 4))
                }
                if entries.count > visible {
                    Text("+\(entries.count - visible)").font(.ui(11, .medium, relativeTo: .caption2)).monospacedDigit().foregroundStyle(theme.textSecondary).padding(.leading, 5)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 1.5)
            .frame(maxWidth: .infinity, minHeight: height, alignment: .top)
            .background { RoundedRectangle(cornerRadius: 6).fill(theme.busyShade(level)).padding(.horizontal, 1) }
            .contentShape(.rect).opacity(isOutside ? 0.45 : 1)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(([CivilTime.title(day.date, "EEEE, MMMM d")] + [busy, phase?.moon.name, noteCount(day.dayNotes.count)].compactMap { $0 } + [spoken.isEmpty ? "nothing planned" : spoken.joined(separator: ", ")]).joined(separator: ", "))
    }
}
