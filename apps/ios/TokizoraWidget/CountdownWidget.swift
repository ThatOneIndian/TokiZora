import SwiftUI
import TokizoraCoreKit
import WidgetKit

/// The next trip or marked item and the days left: small on the home screen, and on the lock screen.
struct CountdownWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "countdown", provider: CountdownProvider()) { CountdownView(entry: $0) }
            .configurationDisplayName("Countdown")
            .description("Days until your next trip or marked day.")
            .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
            .contentMarginsDisabled()
    }
}

struct CountdownEntry: TimelineEntry {
    var date: Date
    var today: String
    /// Soonest first. The days are worked out for `today` when drawn, so each midnight is an entry.
    var lines: [CountdownLine] = []
    var appearance = "yozora"
    var layerColors: [String: String] = [:]
}

struct CountdownProvider: TimelineProvider {
    /// A midnight each for a fortnight, then the system asks again; the app asks after every change.
    private static let midnights = 14

    func placeholder(in context: Context) -> CountdownEntry { CountdownEntry(date: .now, today: CivilTime.day(.now, in: .current)) }
    func getSnapshot(in context: Context, completion: @escaping (CountdownEntry) -> Void) { completion(entries(from: .now)[0]) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<CountdownEntry>) -> Void) {
        completion(Timeline(entries: entries(from: .now), policy: .atEnd))
    }

    private func entries(from now: Date) -> [CountdownEntry] {
        let data = WidgetData.read()
        let zone = data?.zone ?? .current
        let today = CivilTime.day(now, in: zone)
        guard let data, let engine = try? data.engine(), let found = try? engine.countdowns(tz: zone.identifier, limit: 5) else {
            return [CountdownEntry(date: now, today: today)]
        }
        func entry(_ date: Date, _ day: String) -> CountdownEntry {
            CountdownEntry(date: date, today: day, lines: found.map(CountdownLine.init), appearance: data.appearance, layerColors: engine.layerColors())
        }
        let later = (1...Self.midnights).compactMap { n -> CountdownEntry? in
            let day = CivilTime.addDays(today, n)
            return CivilTime.parseLocal("\(day)T00:00:00", in: zone).map { entry($0, day) }
        }
        return [entry(now, today)] + later
    }
}

struct CountdownView: View {
    let entry: CountdownEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var theme: Theme { Theme.named(entry.appearance, isNight: scheme == .dark).with(layerColors: entry.layerColors) }
    private var next: CountdownLine? { CountdownLine.next(of: entry.lines, on: entry.today) }

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular: circular
            case .accessoryRectangular: rectangular
            case .accessoryInline: inline
            default: home
            }
        }
        .widgetURL(next.map { WidgetLink.day($0.date) })
        .containerBackground(family == .systemSmall ? theme.sky : .clear, for: .widget)
    }

    private var empty: String { "Nothing to count down to" }

    private func big(_ line: CountdownLine) -> (number: String, unit: String?) { CountdownLine.big(days: line.days(on: entry.today)) }

    private var home: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let next {
                let (number, unit) = big(next)
                Spacer(minLength: 0)
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(number).font(.ui(unit == nil ? 34 : 52, .semibold)).monospacedDigit().foregroundStyle(theme.goldText)
                    if let unit { Text(unit).font(.ui(15, .medium)).foregroundStyle(theme.textSecondary) }
                }
                .lineLimit(1).minimumScaleFactor(0.6)
                Text(next.title).font(.ui(15, .medium)).foregroundStyle(theme.textPrimary).lineLimit(2)
            } else {
                Spacer(minLength: 0)
                Text("✦").font(.system(size: 18)).foregroundStyle(theme.goldText).accessibilityHidden(true)
                Text(empty).font(.editorial(.title2)).foregroundStyle(theme.textPrimary).lineLimit(3).minimumScaleFactor(0.7)
            }
            Spacer(minLength: 0)
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge) // The box does not grow with the text.
        .frame(maxWidth: .infinity, alignment: .leading).padding(16)
        .accessibilityElement(children: .ignore).accessibilityLabel(spoken)
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let next {
                let (number, unit) = big(next)
                VStack(spacing: -2) {
                    Text(unit == nil ? "Today" : number).font(.ui(unit == nil ? 13 : 24, .semibold)).monospacedDigit().minimumScaleFactor(0.6)
                    if let unit { Text(unit).font(.ui(10, .medium)) }
                }
            } else {
                Image(systemName: "sparkle")
            }
        }
        .widgetAccentable().accessibilityElement(children: .ignore).accessibilityLabel(spoken)
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let next {
                let (number, unit) = big(next)
                (Text(number).font(.ui(26, .semibold)).monospacedDigit() + Text(unit.map { " \($0)" } ?? "").font(.ui(14, .medium))).widgetAccentable()
                Text(next.title).font(.ui(14, .semibold)).lineLimit(2)
            } else {
                Text(empty).font(.ui(14, .semibold)).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore).accessibilityLabel(spoken)
    }

    private var inline: some View {
        Text(next.map { "\(CountdownLine.short(days: $0.days(on: entry.today))) · \($0.title)" } ?? empty)
    }

    private var spoken: String {
        guard let next else { return empty }
        return "\(next.title), \(CountdownLine.phrase(days: next.days(on: entry.today)).lowercased())"
    }
}
