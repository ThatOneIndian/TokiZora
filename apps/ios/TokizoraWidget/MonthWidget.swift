import SwiftUI
import TokizoraCoreKit
import WidgetKit

/// The current month with the titles of what is on each day. A tap on a day opens it.
struct MonthWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "month", provider: MonthProvider()) { MonthWidgetView(entry: $0) }
            .configurationDisplayName("Month")
            .description("This month, with what is on each day.")
            .supportedFamilies([.systemLarge])
            .contentMarginsDisabled()
    }
}

struct MonthEntry: TimelineEntry {
    var date: Date
    var today: String
    var weeks: [[ProjectedDay]] = []
    var appearance = "yozora"
    var layerColors: [String: String] = [:]
    var shadeBusy = true
}

struct MonthProvider: TimelineProvider {
    func placeholder(in context: Context) -> MonthEntry { MonthEntry(date: .now, today: CivilTime.day(.now, in: .current)) }
    func getSnapshot(in context: Context, completion: @escaping (MonthEntry) -> Void) { completion(entry(at: .now)) }

    /// The app asks for a new one after every change; otherwise only the day changes.
    func getTimeline(in context: Context, completion: @escaping (Timeline<MonthEntry>) -> Void) {
        let now = entry(at: .now)
        let midnight = CivilTime.parseLocal("\(CivilTime.addDays(now.today, 1))T00:00:00", in: WidgetData.read()?.zone ?? .current)
        completion(Timeline(entries: [now] + [midnight].compactMap { $0 }.map(entry), policy: .atEnd))
    }

    private func entry(at date: Date) -> MonthEntry {
        guard let data = WidgetData.read(), let engine = try? data.engine() else { return MonthEntry(date: date, today: CivilTime.day(date, in: .current)) }
        let today = CivilTime.day(date, in: data.zone)
        return MonthEntry(date: date, today: today, weeks: monthWeeks(engine, today: today, zone: data.zone),
                          appearance: data.appearance, layerColors: engine.layerColors(), shadeBusy: data.shadeBusy ?? true)
    }
}

struct MonthWidgetView: View {
    let entry: MonthEntry
    @Environment(\.colorScheme) private var scheme

    private let line = 12.0

    var body: some View {
        let theme = Theme.named(entry.appearance, isNight: scheme == .dark).with(layerColors: entry.layerColors)
        VStack(spacing: 4) {
            HStack {
                Text(CivilTime.title(entry.today, "MMMM yyyy")).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary)
                Spacer(minLength: 0)
                Link(destination: WidgetLink.add) {
                    Image(systemName: "plus").font(.body.weight(.semibold)).foregroundStyle(theme.goldText).frame(width: 44, height: 28, alignment: .trailing).contentShape(.rect)
                }
                .accessibilityLabel("Quick add")
            }
            .padding(.horizontal, 6)
            HStack(spacing: 0) {
                ForEach(entry.weeks.first ?? [], id: \.date) { day in
                    Text(CivilTime.title(day.date, "EEE")).font(.ui(10, .medium)).foregroundStyle(theme.textTertiary).frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            if entry.weeks.isEmpty {
                Text("Open Tokizora once to see your month here.").font(.ui(13)).foregroundStyle(theme.textSecondary).frame(maxHeight: .infinity)
            }
            GeometryReader { geo in
                let height = geo.size.height / Double(max(entry.weeks.count, 1))
                VStack(spacing: 0) { ForEach(entry.weeks, id: \.first?.date) { week($0, height, theme) } }
            }
        }
        .dynamicTypeSize(.large) // The box does not grow with the text.
        .padding(.horizontal, 10).padding(.top, 10).padding(.bottom, 8)
        .containerBackground(theme.sky, for: .widget)
    }

    private func week(_ days: [ProjectedDay], _ height: Double, _ theme: Theme) -> some View {
        let trip = days.lazy.compactMap(\.contextRibbons.first).first
        let visible = max(1, Int((height - 18 - (trip == nil ? 0 : line + 1)) / (line + 1)))
        return ZStack(alignment: .topLeading) {
            HStack(spacing: 0) {
                ForEach(days) { day in
                    Link(destination: WidgetLink.day(day.date)) { cell(day, visible, hasTrip: trip != nil, theme) }
                }
            }
            if let trip { bar(trip, days, theme).padding(.top, 17) }
        }
        .frame(height: height, alignment: .top)
        .overlay(alignment: .top) { theme.border.frame(height: 1) }
    }

    private func bar(_ trip: CalendarItem, _ days: [ProjectedDay], _ theme: Theme) -> some View {
        GeometryReader { geo in
            let covered = days.indices.filter { days[$0].contextRibbons.contains { $0.id == trip.id } }
            let (from, to, cell) = (covered.first ?? 0, covered.last ?? 0, geo.size.width / 7)
            Text("✦ \(trip.shownTitle)").font(.ui(9, .medium)).lineLimit(1).foregroundStyle(theme.goldText).padding(.horizontal, 3)
                .frame(width: cell * Double(to - from + 1) - 2, height: line, alignment: .leading)
                .background(theme.gold.opacity(0.18), in: .rect(cornerRadius: 3))
                .offset(x: cell * Double(from) + 1)
        }
        .frame(height: line).allowsHitTesting(false).accessibilityHidden(true)
    }

    private func cell(_ day: ProjectedDay, _ visible: Int, hasTrip: Bool, _ theme: Theme) -> some View {
        let entries = day.allDayItems.map { (id: $0.id, title: $0.markedTitle, spoken: $0.spokenTitle, color: theme.accent(for: $0)) }
            + day.timedItems.map { (id: $0.occurrenceId, title: $0.busyOnly ? "Busy" : $0.item.markedTitle, spoken: $0.busyOnly ? "Busy" : $0.item.spokenTitle, color: theme.accent(for: $0)) }
        let isToday = day.date == entry.today
        let spoken = (day.contextRibbons.map(\.shownTitle) + entries.map(\.spoken)).joined(separator: ", ")
        let level = entry.shadeBusy ? day.busyLevel : 0
        let busy = entry.shadeBusy ? day.busyWord.map { $0 + ", " } ?? "" : ""
        return VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 2) {
                Text(CivilTime.title(day.date, "d")).font(.ui(11, isToday ? .bold : .regular)).foregroundStyle(isToday ? theme.sky : theme.textSecondary)
                    .frame(minWidth: 16).background { if isToday { Capsule().fill(theme.gold) } }
                Spacer(minLength: 0)
                if entries.count > visible { Text("+\(entries.count - visible)").font(.ui(9, .medium)).foregroundStyle(theme.textSecondary).padding(.trailing, 4) }
            }
            .monospacedDigit().frame(height: 15)
            if hasTrip { Color.clear.frame(height: line) }
            ForEach(entries.prefix(visible), id: \.id) { item in
                Text(item.title).font(.ui(9, .medium)).lineLimit(1).foregroundStyle(theme.textPrimary).padding(.leading, 3)
                    .frame(maxWidth: .infinity, alignment: .leading).frame(height: line)
                    .background(item.color.opacity(theme.isDark ? 0.24 : 0.16))
                    .overlay(alignment: .leading) { item.color.frame(width: 1.5) }
                    .clipShape(.rect(cornerRadius: 2.5))
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 1).padding(.top, 1)
        .background { RoundedRectangle(cornerRadius: 4).fill(theme.busyShade(level)).padding(.horizontal, 0.5) }
        .opacity(day.date.prefix(7) == entry.today.prefix(7) ? 1 : 0.45)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(CivilTime.title(day.date, "EEEE, MMMM d")), \(busy)\(spoken.isEmpty ? "nothing planned" : spoken)")
    }
}
