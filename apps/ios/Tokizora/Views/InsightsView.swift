import SwiftUI
import TokizoraCoreKit

/// Where the time went this week or month: a total, a bar a day, and a line a calendar. Nothing to reach, nothing red.
struct InsightsView: View {
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var isMonth = false
    @State private var anchor: String?

    var body: some View {
        let range = Self.range(of: anchor ?? store.today, month: isMonth, weekStart: store.weekStart)
        let insights = store.insights(range.start, range.end)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Picker("Range", selection: $isMonth) { Text("Week").tag(false); Text("Month").tag(true) }
                    .pickerStyle(.segmented).accessibilityIdentifier("insights-range")
                    .onChange(of: isMonth) { anchor = nil }
                arrows(range)
                if let insights {
                    if insights.totalMin == 0 {
                        Text("Nothing planned in this time.").font(.editorial(.title2)).foregroundStyle(theme.textSecondary).frame(maxWidth: .infinity).padding(.top, 30)
                            .accessibilityIdentifier("insights-empty")
                    } else {
                        total(insights)
                        bars(insights)
                        calendars(insights)
                        VStack(alignment: .leading, spacing: 6) {
                            if insights.travelMin > 0 { Text("Travel: \(insights.travelLabel)") }
                            Text("Tasks done: \(insights.tasksDone)").monospacedDigit()
                        }
                        .font(.ui(15)).foregroundStyle(theme.textSecondary)
                    }
                }
            }
            .padding(16)
        }
        .background(theme.sky).navigationTitle("Insights").navigationBarTitleDisplayMode(.inline)
    }

    /// First and last day of the week or month that holds `day`.
    static func range(of day: String, month: Bool, weekStart: WeekStart) -> (start: String, end: String) {
        if month {
            let first = CivilTime.month(day)
            return (first, CivilTime.addDays(CivilTime.month(first, adding: 1), -1))
        }
        let first = CivilTime.weekStart(day, startingOn: weekStart)
        return (first, CivilTime.addDays(first, 6))
    }

    private func arrows(_ range: (start: String, end: String)) -> some View {
        let title = isMonth ? CivilTime.title(range.start, "MMMM yyyy") : CivilTime.title(range.start, "d MMM") + " – " + CivilTime.title(range.end, "d MMM")
        let current = Self.range(of: store.today, month: isMonth, weekStart: store.weekStart)
        let isCurrent = range.start >= current.start
        return HStack {
            Button { move(range, -1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                .accessibilityLabel(isMonth ? "Earlier month" : "Earlier week").accessibilityIdentifier("insights-earlier")
            Spacer()
            Text(title).font(.ui(17, .semibold)).monospacedDigit().foregroundStyle(theme.textPrimary).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
            Spacer()
            Button { move(range, 1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                .disabled(isCurrent).opacity(isCurrent ? 0.35 : 1).accessibilityLabel(isMonth ? "Later month" : "Later week").accessibilityIdentifier("insights-later")
        }
        .foregroundStyle(theme.goldText)
    }

    private func move(_ range: (start: String, end: String), _ delta: Int) {
        anchor = isMonth ? CivilTime.month(range.start, adding: delta) : CivilTime.addDays(range.start, 7 * delta)
    }

    private func total(_ insights: Insights) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(insights.totalLabel).font(.ui(34, .semibold)).monospacedDigit().foregroundStyle(theme.textPrimary).accessibilityIdentifier("insights-total")
            if !insights.changeLabel.isEmpty { Text(insights.changeLabel).font(.ui(14)).foregroundStyle(theme.textSecondary) }
        }
        .accessibilityElement(children: .combine)
    }

    private func bars(_ insights: Insights) -> some View {
        let most = Double(max(insights.days.map(\.minutes).max() ?? 1, 1))
        // A month's thirty bars drop their labels when the text is large; nothing overlaps.
        let labels = !isMonth || textSize < .accessibility1
        return HStack(alignment: .bottom, spacing: isMonth ? 2 : 8) {
            ForEach(insights.days) { day in
                let isToday = day.date == store.today
                VStack(spacing: 4) {
                    Capsule().fill(theme.gold.opacity(isToday ? 1 : 0.55)).frame(maxWidth: isMonth ? 10 : 28).frame(height: max(4, 90 * Double(day.minutes) / most))
                    if labels {
                        Text(isMonth ? (Int(day.date.suffix(2)).map { $0 % 7 == 1 ? String($0) : "" } ?? "") : CivilTime.title(day.date, "EEEEE"))
                            .font(.ui(11, isToday ? .bold : .regular, relativeTo: .caption2)).monospacedDigit().foregroundStyle(isToday ? theme.goldText : theme.textTertiary)
                            .lineLimit(1).fixedSize().frame(height: 14)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .bottom)
                .accessibilityElement(children: .ignore).accessibilityLabel("\(CivilTime.title(day.date, "EEEE")), \(day.label)" + (isToday ? ", today" : ""))
            }
        }
        .frame(height: 120, alignment: .bottom).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityIdentifier("insights-bars")
    }

    /// The core names the main calendar by its id when it was never saved; the app calls it Personal.
    static func name(_ share: Insights.Share) -> String { Layer(id: share.calendarId, name: share.name).displayName }

    private func calendars(_ insights: Insights) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(insights.calendars) { share in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(Self.name(share)).font(.ui(16, .medium)).foregroundStyle(theme.textPrimary)
                        Spacer(minLength: 8)
                        Text(share.label).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textSecondary)
                    }
                    GeometryReader { geo in
                        Capsule().fill(theme.border).overlay(alignment: .leading) {
                            Capsule().fill(share.colorHex.map(theme.accent(hex:)) ?? theme.blue).frame(width: max(4, geo.size.width * share.share))
                        }
                    }
                    .frame(height: 4)
                }
                .accessibilityElement(children: .ignore).accessibilityLabel("\(Self.name(share)), \(share.label)")
            }
        }
    }
}
