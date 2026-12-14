import Foundation
import TokizoraCoreKit

/// One thing counted down to, kept as its date so the days can be worked out again at every midnight.
struct CountdownLine: Equatable {
    var id: String
    var title: String
    /// First day, in the view zone.
    var date: String

    init(id: String, title: String, date: String) { (self.id, self.title, self.date) = (id, title, date) }
    init(_ countdown: Countdown) { (id, title, date) = (countdown.item.id, countdown.item.shownTitle, countdown.date) }

    /// Days left on `today`. Never read from the engine's own count, which is only right until midnight.
    func days(on today: String) -> Int { CivilTime.days(from: today, to: date) }

    /// The next one that is not over on `today`; `lines` are soonest first.
    static func next(of lines: [CountdownLine], on today: String) -> CountdownLine? { lines.first { $0.days(on: today) >= 0 } }

    /// "in 12 days", "Tomorrow", "Today".
    static func phrase(days: Int) -> String { days > 1 ? "in \(days) days" : short(days: days) }

    /// "12 days", "Tomorrow", "Today".
    static func short(days: Int) -> String { days <= 0 ? "Today" : days == 1 ? "Tomorrow" : "\(days) days" }

    /// The number a widget shows big, with its small word under it; "Today" stands alone.
    static func big(days: Int) -> (number: String, unit: String?) {
        days <= 0 ? ("Today", nil) : ("\(days)", days == 1 ? "day" : "days")
    }
}
