import Foundation
import SwiftUI
import TokizoraCoreKit

/// What is left of today, then tomorrow. Same rules as `Agenda` in the Android app.
struct Agenda {
    struct Line: Identifiable {
        var id: String
        var date: String
        var startMin: Int
        var time: String
        var title: String
        /// The task a tick would complete: one that is stored as it is shown.
        var taskId: String?
        var color: (Theme) -> Color
    }

    var today: String
    var lines: [Line]
    /// Minutes of today at which something ends and drops off.
    var endings: [Int]

    init(days: [ProjectedDay], today: String, minute: Int) {
        var seen = Set<String>()
        var endings = Set<Int>()
        var lines: [Line] = []
        for day in days {
            let isToday = day.date == today
            for item in day.contextRibbons + day.allDayItems where !item.isCompleted {
                let isTrip = item.kind == .context
                lines.append(Line(id: item.id, date: day.date, startMin: 0, time: "All day", title: (isTrip ? "✦ " : "") + item.markedTitle, taskId: nil) {
                    isTrip ? $0.gold : $0.accent(for: item)
                })
            }
            let timed = day.timedItems.filter { !$0.item.isCompleted && !$0.busyOnly && (!isToday || $0.endMin > minute) }
            for event in timed.sorted(by: { $0.startMin < $1.startMin }) {
                if isToday { endings.insert(event.endMin) }
                lines.append(Line(id: event.occurrenceId, date: day.date, startMin: event.startMin, time: event.zoneLabel ?? event.startLabel, title: event.item.markedTitle,
                                  taskId: event.item.canTick ? event.item.id : nil) { $0.accent(for: event) })
            }
        }
        self.today = today
        // A trip or a night train is listed once, on its first day.
        self.lines = lines.filter { seen.insert($0.id).inserted }
        self.endings = endings.sorted()
    }
}

extension CalendarItem {
    /// The title to show anywhere but in the form's title field.
    var shownTitle: String {
        let shown = displayTitle ?? title
        return shown.isEmpty ? "Untitled" : shown
    }

    /// For the eye: a pencilled-in item has a question mark after its title.
    var markedTitle: String { shownTitle + (isTentative ? " ?" : "") }
    /// For the ear.
    var spokenTitle: String { shownTitle + (isTentative ? ", tentative" : "") }
}

extension CalendarItem {
    /// A task that can be ticked off from the widget: not repeating, not the phone's own.
    var canTick: Bool { kind == .task && rrule == nil && recurrenceMasterId == nil && !isShownOnly }
}

/// The agenda list of the app: days that have something, and each run of days with nothing folded
/// into one line. Today always has its own block, empty or not, so that "Today" has a place to go.
enum AgendaList {
    struct Row: Identifiable {
        var id: String
        var item: CalendarItem
        /// `All day`, or the start as the phone writes it.
        var time: String
        var title: String
        var isTrip: Bool
        var isDone: Bool
        var color: (Theme) -> Color
    }

    enum Block: Identifiable {
        case day(date: String, rows: [Row])
        case quiet(from: String, to: String)

        /// Unique, and changes when a run grows, so that a growing run asks for more days again.
        var id: String {
            switch self {
            case let .day(date, _): date
            case let .quiet(from, to): "quiet-\(from)-\(to)"
            }
        }

        var firstDay: String {
            switch self {
            case let .day(date, _): date
            case let .quiet(from, _): from
            }
        }

        func contains(_ day: String) -> Bool {
            switch self {
            case let .day(date, _): date == day
            case let .quiet(from, to): from <= day && day <= to
            }
        }
    }

    /// `days` in order. A trip is listed on each of its days; other all-day items and events that cross
    /// midnight on the first only.
    static func blocks(days: [ProjectedDay], today: String) -> [Block] {
        var seen = Set<String>()
        var blocks: [Block] = []
        for day in days {
            var rows = day.contextRibbons.map { row($0, id: "\(day.date)-\($0.id)", time: "All day", isTrip: true) }
            rows += day.allDayItems.filter { seen.insert($0.id).inserted }.map { row($0, id: $0.id, time: "All day", isTrip: false) }
            for timed in day.timedItems.sorted(by: { $0.startMin < $1.startMin }) where seen.insert(timed.occurrenceId).inserted {
                var made = row(timed.item, id: timed.occurrenceId, time: timed.zoneLabel ?? timed.startLabel, isTrip: false)
                if timed.busyOnly { made.title = "Busy" }
                made.color = { $0.accent(for: timed) }
                rows.append(made)
            }
            if !rows.isEmpty || !day.dayNotes.isEmpty || day.date == today {
                blocks.append(.day(date: day.date, rows: rows))
            } else if case let .quiet(from, _)? = blocks.last {
                blocks[blocks.count - 1] = .quiet(from: from, to: day.date)
            } else {
                blocks.append(.quiet(from: day.date, to: day.date))
            }
        }
        return blocks
    }

    private static func row(_ item: CalendarItem, id: String, time: String, isTrip: Bool) -> Row {
        Row(id: id, item: item, time: time, title: (isTrip ? "✦ " : "") + item.shownTitle, isTrip: isTrip, isDone: item.isCompleted) { isTrip ? $0.gold : $0.accent(for: item) }
    }

    /// `Nothing planned · Tue 16 – Thu 18 Dec`, or `Tue 30 Dec – Fri 2 Jan` across a month.
    static func quietLine(from: String, to: String) -> String {
        let dates = from == to ? CivilTime.title(from, "EEE d MMM")
            : from.prefix(7) == to.prefix(7) ? "\(CivilTime.title(from, "EEE d")) – \(CivilTime.title(to, "EEE d MMM"))"
            : "\(CivilTime.title(from, "EEE d MMM")) – \(CivilTime.title(to, "EEE d MMM"))"
        return "Nothing planned · \(dates)"
    }

    /// `Today · Sun 13 Dec`, `Tomorrow · Mon 14 Dec`, or `Tue 16 Dec`.
    static func heading(_ day: String, today: String) -> String {
        let text = CivilTime.title(day, "EEE d MMM")
        switch CivilTime.days(from: today, to: day) {
        case 0: return "Today · \(text)"
        case 1: return "Tomorrow · \(text)"
        default: return text
        }
    }
}
