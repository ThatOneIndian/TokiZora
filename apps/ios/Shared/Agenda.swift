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
                lines.append(Line(id: item.id, date: day.date, startMin: 0, time: "All day", title: (isTrip ? "✦ " : "") + item.shownTitle, taskId: nil) {
                    isTrip ? $0.gold : $0.accent(for: item)
                })
            }
            let timed = day.timedItems.filter { !$0.item.isCompleted && !$0.busyOnly && (!isToday || $0.endMin > minute) }
            for event in timed.sorted(by: { $0.startMin < $1.startMin }) {
                if isToday { endings.insert(event.endMin) }
                lines.append(Line(id: event.occurrenceId, date: day.date, startMin: event.startMin, time: event.startLabel, title: event.item.shownTitle,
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
}

extension CalendarItem {
    /// A task that can be ticked off from the widget: not repeating, not the phone's own.
    var canTick: Bool { kind == .task && rrule == nil && recurrenceMasterId == nil && !isShownOnly }
}
