import SwiftUI
import TokizoraCoreKit

/// Twelve small months in one scrolling list, shaded by how full the days are, with thin bars for trips and
/// longer plans and short titled lines for what to count down to. Tap a day for Day, a month's name for Month.
struct YearView: View {
    let openDay: (String) -> Void
    let openMonth: (String) -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.room) private var room
    @State private var year: Int?
    @State private var openMarks: Set<String> = []

    private var shownYear: Int { year ?? Int(store.selectedDay.prefix(4)) ?? 2026 }
    private var thisYear: Int { Int(store.today.prefix(4)) ?? 2026 }

    var body: some View {
        let plan = store.year(shownYear)
        VStack(spacing: 0) {
            top
            ScrollViewReader { proxy in
                ScrollView {
                    let columns = Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: (textSize >= .accessibility1 ? 1 : 2) * (room == .phone ? 1 : 2))
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 18) {
                        ForEach(1...12, id: \.self) { n in
                            let month = String(format: "%04d-%02d", shownYear, n)
                            if let plan { MonthBlock(month: month, plan: plan, openDay: openDay, openMonth: openMonth, marksOpen: openMarks.contains(month)) { openMarks.insert(month) }.id(month) }
                        }
                    }
                    .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 90)
                }
                .onChange(of: shownYear, initial: true) { toThisMonth(proxy) }
            }
        }
    }

    private func toThisMonth(_ proxy: ScrollViewProxy) {
        if shownYear == thisYear { proxy.scrollTo(String(store.today.prefix(7)), anchor: .top) }
    }

    private var top: some View {
        HStack(spacing: 4) {
            Button { year = shownYear - 1 } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                .accessibilityLabel("Earlier year").accessibilityIdentifier("year-earlier")
            Text(String(shownYear)).font(.editorial(.title)).monospacedDigit().foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader).accessibilityIdentifier("year-title")
            Button { year = shownYear + 1 } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                .accessibilityLabel("Later year").accessibilityIdentifier("year-later")
            Spacer(minLength: 0)
            if shownYear != thisYear {
                Button("Today") { year = thisYear }.font(.ui(15, .semibold)).foregroundStyle(theme.goldText).frame(minHeight: 44).padding(.horizontal, 8)
            }
            filter
        }
        .foregroundStyle(theme.textSecondary).padding(.horizontal, 12)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// Calendars with ticks; all of them when none was unticked.
    private var filter: some View {
        let rows = store.calendars
        return Menu {
            ForEach(rows) { row in
                let isOn = store.yearFilter?.contains(row.id) ?? true
                Button { toggle(row.id, all: rows.map(\.id)) } label: { Label(row.layer.displayName, systemImage: isOn ? "checkmark" : "circle") }
            }
        } label: {
            Image(systemName: "line.3.horizontal.decrease.circle" + (store.yearFilter == nil ? "" : ".fill")).font(.title3).frame(width: 44, height: 44)
        }
        .accessibilityLabel("Calendars").accessibilityIdentifier("year-filter")
    }

    private func toggle(_ id: String, all: [String]) {
        var on = store.yearFilter ?? Set(all)
        if on.contains(id) { on.remove(id) } else { on.insert(id) }
        store.yearFilter = on.count == all.count ? nil : on
    }
}

/// One month: its name, the weekday initials, the days with their bars, then its marks.
private struct MonthBlock: View {
    let month: String
    let plan: YearPlan
    let openDay: (String) -> Void
    let openMonth: (String) -> Void
    let marksOpen: Bool
    let openMarks: () -> Void

    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    private let numberHeight = 20.0
    private let laneHeight = 5.0

    var body: some View {
        let weeks = YearLayout.weeks(of: month, weekStart: store.weekStart)
        let days = Dictionary(uniqueKeysWithValues: plan.days.filter { $0.date.hasPrefix(month) }.map { ($0.date, $0) })
        let segments = weeks.map { YearLayout.segments(of: plan.bars, in: $0) }
        let lanes = min(plan.laneCount, 2)
        let rowHeight = numberHeight + Double(lanes) * laneHeight + (segments.contains { $0.hidden > 0 } ? 10 : 2)
        VStack(alignment: .leading, spacing: 4) {
            Button { openMonth(month + "-01") } label: {
                Text(CivilTime.title(month + "-01", "MMMM")).font(.ui(15, .semibold)).foregroundStyle(month == store.today.prefix(7) ? theme.goldText : theme.textPrimary)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel(CivilTime.title(month + "-01", "MMMM yyyy")).accessibilityHint("Shows this month")
            .accessibilityIdentifier("year-month-\(month)")
            initials
            GeometryReader { geo in
                let cell = geo.size.width / 7
                VStack(spacing: 0) {
                    ForEach(Array(weeks.enumerated()), id: \.offset) { index, week in
                        weekRow(week, days: days, segments: segments[index], cell: cell, height: rowHeight)
                    }
                }
                .contentShape(.rect)
                .onTapGesture { point in
                    let row = Int(point.y / rowHeight), column = Int(point.x / cell)
                    if weeks.indices.contains(row), (0..<7).contains(column), let day = weeks[row][column] { openDay(day) }
                }
            }
            .frame(height: rowHeight * Double(weeks.count)).dynamicTypeSize(...DynamicTypeSize.large) // Cells keep their size; the names and lines scale.
            .accessibilityElement(children: .ignore).accessibilityLabel(summary(days)).accessibilityAddTraits(.isButton)
            .accessibilityHint("Shows the first busy day").accessibilityAction { if let first = days.values.filter({ $0.busyLevel > 0 }).map(\.date).min() { openDay(first) } }
            marks
        }
    }

    private var initials: some View {
        HStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { column in
                let day = CivilTime.addDays(CivilTime.weekStart("2026-12-14", startingOn: store.weekStart), column)
                Text(CivilTime.title(day, "EEEEE")).font(.ui(10, .medium, relativeTo: .caption2)).foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity)
            }
        }
        .accessibilityHidden(true).dynamicTypeSize(...DynamicTypeSize.large)
    }

    private func weekRow(_ week: [String?], days: [String: YearPlan.Day], segments: (shown: [YearLayout.Segment], hidden: Int), cell: Double, height: Double) -> some View {
        ZStack(alignment: .topLeading) {
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { column in
                    if let date = week[column] { number(date, days[date]).frame(width: cell, height: numberHeight) } else { Color.clear.frame(width: cell, height: numberHeight) }
                }
            }
            ForEach(Array(segments.shown.enumerated()), id: \.offset) { _, segment in
                Capsule().fill(segment.bar.isTrip ? theme.gold : segment.bar.colorHex.map(theme.accent(hex:)) ?? theme.blue)
                    .frame(width: cell * Double(segment.to - segment.from + 1) - 2, height: 3)
                    .offset(x: cell * Double(segment.from) + 1, y: numberHeight + Double(segment.lane) * laneHeight)
            }
            if segments.hidden > 0 {
                Text("+\(segments.hidden)").font(.ui(9, .medium, relativeTo: .caption2)).monospacedDigit().foregroundStyle(theme.textSecondary)
                    .offset(x: 2, y: height - 11)
            }
        }
        .frame(height: height, alignment: .top)
    }

    private func number(_ date: String, _ day: YearPlan.Day?) -> some View {
        let isToday = date == store.today, isHoliday = day?.holiday != nil
        return Text(CivilTime.title(date, "d")).font(.ui(11, isHoliday || isToday ? .bold : .regular, relativeTo: .caption2)).monospacedDigit()
            .foregroundStyle(isToday ? theme.goldText : isHoliday ? theme.roseText : theme.textPrimary)
            .frame(width: 22, height: 18)
            .background(theme.busyShade(day?.busyLevel ?? 0), in: .rect(cornerRadius: 4))
            .overlay { if isToday { Circle().strokeBorder(theme.gold, lineWidth: 1.2) } }
    }

    @ViewBuilder private var marks: some View {
        let split = YearLayout.marks(plan.marks, in: month, limit: marksOpen ? .max : 3)
        ForEach(Array(split.shown.enumerated()), id: \.offset) { _, mark in
            Button { openDay(mark.date) } label: {
                Text("\(CivilTime.title(mark.date, "d")) \(mark.title)").font(.ui(12, mark.isUrgent ? .semibold : .regular, relativeTo: .caption)).monospacedDigit()
                    .foregroundStyle(mark.isUrgent ? theme.textPrimary : theme.textSecondary).lineLimit(1)
                    .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityIdentifier("year-mark")
        }
        if split.more > 0 {
            Button(action: openMarks) {
                Text("+\(split.more) more").font(.ui(12, .medium, relativeTo: .caption)).monospacedDigit().foregroundStyle(theme.goldText)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }

    private func summary(_ days: [String: YearPlan.Day]) -> String {
        let busy = days.values.filter { $0.busyLevel > 0 }.count
        let holidays = days.values.compactMap(\.holiday).sorted()
        let trips = Set(plan.bars.filter { $0.isTrip && $0.startDate.prefix(7) <= month && $0.endDate.prefix(7) >= month }.map(\.title)).sorted()
        let parts = [busy == 0 ? "nothing planned" : busy == 1 ? "1 busy day" : "\(busy) busy days"]
            + (holidays.isEmpty ? [] : ["Holidays: " + holidays.joined(separator: ", ")]) + (trips.isEmpty ? [] : ["Trips: " + trips.joined(separator: ", ")])
        return CivilTime.title(month + "-01", "MMMM") + ", " + parts.joined(separator: ". ")
    }
}
