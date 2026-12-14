import Foundation
import TokizoraCoreKit

extension ProjectedDay {
    /// What a screen reader adds for a shaded day; the lighter ones say nothing.
    var busyWord: String? { busyLevel >= 3 ? "very busy" : busyLevel == 2 ? "busy" : nil }
}

/// The month widget's rows: the whole weeks of the month that `today` is in, a week to a row, from
/// the first day of the week the engine was told about.
func monthWeeks(_ engine: Engine, today: String, zone: TimeZone) -> [[ProjectedDay]] {
    let days = (try? engine.month(String(today.prefix(7)), tz: zone.identifier).days) ?? []
    return stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
}
