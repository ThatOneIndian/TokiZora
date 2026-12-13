import Foundation
import TokizoraCoreKit

extension CalendarItem {
    /// From the phone's own calendar: shown here, changed there.
    var isFromDevice: Bool { id.hasPrefix(DeviceContent.prefix) }
    /// A public holiday the engine works out. Nothing about it can be changed, moved or removed.
    var isHoliday: Bool { id.hasPrefix(DeviceContent.holidayPrefix) }
    /// Shown but never ours to change: the phone's own events and the holidays. Every path that edits,
    /// moves, completes, deletes, duplicates or exports an item must check this (the core refuses too).
    var isShownOnly: Bool { isFromDevice || isHoliday }
}
