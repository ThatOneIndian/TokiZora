import SwiftUI
import UIKit

/// How much room the window has. An iPad window can be as narrow as a phone, so on an iPad only the window counts.
enum Room {
    /// An iPhone, or a small window on an iPad.
    case phone
    /// An iPad upright: seven days in Week, and titles that open their own event in Month.
    case wide
    /// An iPad on its side: the same, with the switch in the title row and a panel beside the calendar.
    case panel

    static func of(_ size: CGSize, isPad: Bool) -> Room {
        if !isPad || size.width < 700 || size.height < 480 { return .phone }
        return size.width < 1000 ? .wide : .panel
    }

    @MainActor static var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
}

extension EnvironmentValues {
    @Entry var room: Room = .phone
}

extension View {
    /// Lists keep a readable width in the middle of an iPad.
    func readableWidth() -> some View { frame(maxWidth: 720).frame(maxWidth: .infinity) }
}

/// What fits in a day of Month on an iPad.
enum WideMonthLayout {
    static let pill = 24.0
    static let more = 20.0
    static let number = 34.0

    /// Titles that fit in `room` points, keeping a line for "+2 more" only when something is left out.
    static func shown(_ count: Int, room: Double, scale: Double = 1) -> Int {
        let each = pill * scale + 2
        if Double(count) * each <= room { return count }
        return min(max(Int((room - more * scale) / each), 1), count)
    }

    /// `9 AM` for a full hour; there is no room to spare beside a title. 24-hour times stay whole.
    static func time(_ label: String, hour12: Bool) -> String { hour12 ? label.replacingOccurrences(of: ":00", with: "") : label }
}
