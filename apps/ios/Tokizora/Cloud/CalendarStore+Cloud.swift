import Foundation
import TokizoraCoreKit

/// What is different between two versions of an item.
struct ConflictLine: Equatable { var label: String, mine: String, theirs: String }

extension CloudConflict {
    /// Without `theirs` it was deleted on the other device.
    func lines(_ theirs: CalendarItem?, zone: TimeZone, _ locale: DeviceLocale) -> [ConflictLine] {
        guard let theirs else { return [ConflictLine(label: "Item", mine: mine.whenText(in: zone, locale), theirs: "Deleted")] }
        let parts: [(String, (CalendarItem) -> String)] = [
            ("Title", { $0.title.isEmpty ? "Untitled" : $0.title }),
            ("When", { $0.whenText(in: zone, locale) }),
            ("Where", { $0.location.isEmpty ? "Nowhere" : $0.location }),
            ("Notes", { $0.notes.isEmpty ? "None" : $0.notes }),
            ("Done", { $0.isCompleted ? "Yes" : "No" }),
        ]
        let lines = parts.map { ConflictLine(label: $0.0, mine: $0.1(mine), theirs: $0.1(theirs)) }.filter { $0.mine != $0.theirs }
        return lines.isEmpty ? [ConflictLine(label: "Details", mine: "Changed here", theirs: "Changed there")] : lines
    }
}
