import SwiftUI
import TokizoraCoreKit

/// Four weeks at a glance. Cells show real titles, never dots.
struct WeeksView: View {
    let openDay: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var start: String?

    private let visible = 4

    var body: some View {
        let first = start ?? CivilTime.weekStart(store.today)
        let last = CivilTime.addDays(first, 27)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Text(CivilTime.title(CivilTime.addDays(first, 7), "MMMM yyyy")).font(.editorial(.title)).foregroundStyle(theme.textPrimary)
                    .lineLimit(1).minimumScaleFactor(0.6).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 4)
                if start != nil { Button("Today") { start = nil }.font(.ui(15, .semibold)).frame(minWidth: 52, minHeight: 44) }
                stepButton("chevron.left", "Earlier week", first, -7)
                stepButton("chevron.right", "Later week", first, 7)
            }
            .foregroundStyle(theme.goldText).padding(.horizontal, 16)
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    Text(CivilTime.title(CivilTime.addDays(first, i), "EEE")).font(.ui(12, .medium, relativeTo: .caption))
                        .foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity)
                }
            }
            .padding(.bottom, 6).accessibilityHidden(true)
            if let range = store.range(from: first, to: last) {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(0..<4, id: \.self) { week in
                            weekRow(Array(range.days.dropFirst(week * 7).prefix(7)))
                        }
                    }
                }
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    private func stepButton(_ image: String, _ label: String, _ first: String, _ days: Int) -> some View {
        Button { start = CivilTime.addDays(first, days) } label: { Image(systemName: image).frame(width: 44, height: 44) }.accessibilityLabel(label)
    }

    private func weekRow(_ days: [ProjectedDay]) -> some View {
        var seen = Set<String>()
        let ribbons = days.flatMap(\.contextRibbons).filter { seen.insert($0.id).inserted }
        return VStack(spacing: 2) {
            ForEach(ribbons) { ribbon in
                let covered = days.indices.filter { days[$0].contextRibbons.contains { $0.id == ribbon.id } }
                ribbonBar(ribbon, from: covered.first ?? 0, to: covered.last ?? 0)
            }
            HStack(alignment: .top, spacing: 0) { ForEach(days) { dayCell($0) } }
        }
        .padding(.top, 4)
        .overlay(alignment: .top) { theme.border.frame(height: 1) }
    }

    private func ribbonBar(_ ribbon: CalendarItem, from: Int, to: Int) -> some View {
        GeometryReader { geo in
            let cell = geo.size.width / 7
            Text("✦ \(ribbon.shownTitle)").font(.ui(11, .medium, relativeTo: .caption2)).lineLimit(1).foregroundStyle(theme.goldText)
                .padding(.horizontal, 6).frame(width: cell * Double(to - from + 1) - 4, height: 18, alignment: .leading)
                .background(theme.gold.opacity(0.16), in: .rect(cornerRadius: 5))
                .offset(x: cell * Double(from) + 2)
        }
        .frame(height: 18).accessibilityHidden(true)
    }

    private func dayCell(_ day: ProjectedDay) -> some View {
        let entries = day.allDayItems.map { (id: $0.id, title: $0.shownTitle, color: theme.accent(for: $0)) }
            + day.timedItems.map { (id: $0.occurrenceId, title: $0.busyOnly ? "Busy" : $0.item.shownTitle, color: theme.accent(for: $0)) }
        let isToday = day.date == store.today
        let spoken = day.contextRibbons.map(\.shownTitle) + entries.map(\.title)
        return Button { openDay(day.date) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(CivilTime.title(day.date, "d")).font(.ui(14, isToday ? .bold : .regular)).monospacedDigit()
                    .foregroundStyle(isToday ? theme.goldText : theme.textSecondary)
                    .frame(maxWidth: .infinity).frame(height: 24)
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
                    Text("+\(entries.count - visible)").font(.ui(11, .medium, relativeTo: .caption2)).monospacedDigit().foregroundStyle(theme.textTertiary).padding(.leading, 5)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 1.5)
            .frame(maxWidth: .infinity, minHeight: 130, alignment: .top).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(CivilTime.title(day.date, "EEEE, MMMM d")), \(spoken.isEmpty ? "nothing planned" : spoken.joined(separator: ", "))")
    }
}
