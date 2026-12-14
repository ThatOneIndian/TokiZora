import AppIntents
import SwiftUI
import TokizoraCoreKit
import WidgetKit

@main
struct TokizoraWidgets: WidgetBundle {
    var body: some Widget {
        AgendaWidget()
        MonthWidget()
        CountdownWidget()
        QuickAddControl()
    }
}

struct AgendaWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "agenda", provider: Provider()) { AgendaView(entry: $0) }
            .configurationDisplayName("Agenda")
            .description("What is next today and tomorrow.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular])
            .contentMarginsDisabled()
    }
}

struct Entry: TimelineEntry {
    var date: Date
    /// `nil` until the app has been opened once.
    var agenda: Agenda?
    var appearance = "yozora"
    var zone = TimeZone.current
    var layerColors: [String: String] = [:]
    /// A 12-hour clock writes longer times, so the time column is wider.
    var hour12 = false
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: .now) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(entries(from: .now)[0])
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let entries = entries(from: .now)
        completion(Timeline(entries: entries, policy: .atEnd))
    }

    /// One for now, one for each time something ends today, and one for midnight.
    private func entries(from now: Date) -> [Entry] {
        let locale = DeviceLocale.current
        guard let data = WidgetData.read(), let engine = try? data.engine(locale: locale) else { return [Entry(date: now)] }
        let zone = data.zone
        func entry(at date: Date) -> Entry? {
            let today = CivilTime.day(date, in: zone)
            guard let days = try? engine.range(today, CivilTime.addDays(today, 1), tz: zone.identifier).days else { return nil }
            return Entry(date: date, agenda: Agenda(days: days, today: today, minute: CivilTime.minuteOfDay(date, in: zone)), appearance: data.appearance, zone: zone, layerColors: engine.layerColors(), hour12: locale.hour12)
        }
        guard let first = entry(at: now), let agenda = first.agenda else { return [Entry(date: now)] }
        let changes = agenda.endings.filter { $0 < 1440 }.compactMap { CivilTime.parseLocal("\(agenda.today)T\(CivilTime.hhmm(minute: $0)):00", in: zone) }
        let midnight = CivilTime.parseLocal("\(CivilTime.addDays(agenda.today, 1))T00:00:00", in: zone)
        return [first] + (changes + [midnight].compactMap { $0 }).filter { $0 > now }.compactMap(entry)
    }
}

struct AgendaView: View {
    let entry: Entry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var theme: Theme {
        Theme.named(entry.appearance, isNight: scheme == .dark).with(layerColors: entry.layerColors)
    }

    var body: some View {
        if family == .accessoryRectangular {
            lockScreen.containerBackground(.clear, for: .widget)
        } else {
            home.containerBackground(theme.sky, for: .widget)
        }
    }

    private var lines: [Agenda.Line] { entry.agenda?.lines ?? [] }
    private var today: String { entry.agenda?.today ?? CivilTime.day(entry.date, in: entry.zone) }

    /// The next timed event; trips and all-day items only when there is nothing else.
    private var lockScreen: some View {
        let next = lines.first { $0.time != "All day" } ?? lines.first
        return VStack(alignment: .leading, spacing: 1) {
            if let next {
                Text((next.date == today ? "" : "Tomorrow ") + next.time).font(.ui(13, .medium)).monospacedDigit().widgetAccentable()
                Text(next.title).font(.ui(15, .semibold)).lineLimit(2)
            } else {
                Text("Room to breathe").font(.ui(15, .semibold))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(next.map(link))
    }

    private var home: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                Text(CivilTime.title(today, family == .systemSmall ? "EEE d" : "EEEE, MMMM d")).font(.ui(16, .semibold)).foregroundStyle(theme.textPrimary)
                    .lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                // A small widget has a single tap target, so no button there.
                if family != .systemSmall {
                    Link(destination: WidgetLink.add) {
                        Image(systemName: "plus").font(.body.weight(.semibold)).foregroundStyle(theme.goldText).frame(width: 44, height: 36).contentShape(.rect)
                    }
                    .accessibilityLabel("Quick add")
                }
            }
            .frame(height: 36).padding(.trailing, family == .systemSmall ? 0 : -12)
            ForEach(rows) { row in
                switch row.content {
                case let .note(text): Text(text).font(.ui(13)).foregroundStyle(theme.textSecondary).frame(height: 24)
                case let .line(line):
                    if family == .systemSmall { view(line) } else { lineRow(line) }
                }
            }
            Spacer(minLength: 0)
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge) // The box does not grow with the text.
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
        .widgetURL(family == .systemSmall ? lines.first.map(link) : nil)
    }

    private struct Row: Identifiable {
        enum Content { case note(String), line(Agenda.Line) }
        var id: String
        var content: Content
    }

    private var rows: [Row] {
        var left = family == .systemLarge ? 10 : 3
        var rows: [Row] = []
        func note(_ text: String) {
            rows.append(Row(id: text, content: .note(text)))
            left -= 1
        }
        if !lines.contains(where: { $0.date == today }) { note("Room to breathe") }
        var day = today
        for line in lines {
            if line.date != day {
                if left < 2 { break } // A heading alone at the bottom says nothing.
                note("Tomorrow")
                day = line.date
            }
            if left <= 0 { break }
            rows.append(Row(id: line.id, content: .line(line)))
            left -= 1
        }
        return rows
    }

    /// A task has a tick button in front; it leaves the line to the outbox, and the next draw drops the task.
    private func lineRow(_ line: Agenda.Line) -> some View {
        HStack(spacing: 0) {
            if let id = line.taskId {
                Button(intent: TickTaskIntent(itemId: id)) {
                    Image(systemName: "circle").font(.body).foregroundStyle(theme.goldText).frame(width: 44, height: 30).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityLabel("Tick off \(line.title)")
            }
            Link(destination: link(line)) { view(line) }
        }
    }

    private func view(_ line: Agenda.Line) -> some View {
        HStack(spacing: 8) {
            line.color(theme).frame(width: 3, height: 20).clipShape(.capsule)
            if family != .systemSmall || line.time != "All day" {
                // The time never gives way to the title.
                Text(line.time).font(.ui(13)).monospacedDigit().foregroundStyle(theme.textSecondary).fixedSize()
                    .frame(minWidth: family == .systemSmall ? nil : entry.hour12 ? 64 : 48, alignment: .leading)
            }
            Text(line.title).font(.ui(15, .medium)).foregroundStyle(theme.textPrimary)
            Spacer(minLength: 0)
        }
        .lineLimit(1).frame(height: 30).contentShape(.rect).accessibilityElement(children: .combine)
    }

    private func link(_ line: Agenda.Line) -> URL {
        let start = CivilTime.parseLocal("\(line.date)T\(CivilTime.hhmm(minute: line.startMin)):00", in: entry.zone) ?? entry.date
        return WidgetLink.event(line.id, start: start)
    }
}

/// Opens Tokizora with Quick Add ready, from Control Center, the lock screen or the Action button.
struct QuickAddControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "quick-add") {
            ControlWidgetButton(action: OpenQuickAddIntent()) { Label("Quick add", systemImage: "plus") }
        }
        .displayName("Quick add")
        .description("Opens Tokizora ready to type an event.")
    }
}
