import Foundation
import TokizoraCoreKit

/// How this iPhone writes times and starts weeks. Read fresh each time: the user can change it in
/// Settings while the app or the widget process is alive. The engine gets it with `setDeviceLocale`
/// and writes its own labels with it; this type writes the ones Swift makes itself.
struct DeviceLocale: Equatable, Sendable {
    var hour12 = false
    var weekStart = WeekStart.monday

    static var current: DeviceLocale {
        make(locale: .autoupdatingCurrent, calendar: .autoupdatingCurrent)
    }

    /// The iPhone's 24-Hour Time switch is stored as one of two flags, which win over the region. They
    /// are read here first because a launch argument sets them too, which is how the UI tests force
    /// either clock. Without a flag, `j` is the template for "the hour as this phone writes it".
    static func make(locale: Locale, calendar: Calendar, defaults: UserDefaults = .standard) -> DeviceLocale {
        let pattern = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: locale) ?? "HH"
        let hour12 = defaults.bool(forKey: "AppleICUForce24HourTime") ? false : defaults.bool(forKey: "AppleICUForce12HourTime") ? true : pattern.contains("a")
        return DeviceLocale(hour12: hour12, weekStart: weekStart(firstWeekday: calendar.firstWeekday))
    }

    /// 1 is Sunday, 7 Saturday. Anything else counts as Monday, the same as on the other platforms.
    static func weekStart(firstWeekday: Int) -> WeekStart {
        switch firstWeekday {
        case 1: .sunday
        case 7: .saturday
        default: .monday
        }
    }

    // MARK: Writing times for people

    /// `2:30 PM`, or `14:30`. Minute 1440 is the end of the day.
    func clock(minute: Int) -> String {
        let (h, m) = (minute / 60, minute % 60)
        guard hour12 else { return String(format: "%02d:%02d", h, m) }
        return String(format: "%d:%02d %@", h % 12 == 0 ? 12 : h % 12, m, h % 24 < 12 ? "AM" : "PM")
    }

    func clock(_ date: Date, in tz: TimeZone) -> String { clock(minute: CivilTime.minuteOfDay(date, in: tz)) }

    /// A whole hour as an hour gutter writes it: `2 PM`, or `14:00`.
    func gutter(hour: Int) -> String { hour12 ? "\(hour % 12 == 0 ? 12 : hour % 12) \(hour % 24 < 12 ? "AM" : "PM")" : String(format: "%02d:00", hour) }

    /// A bare hour in a range such as `9 AM–6 PM`, or `09–18`.
    func compact(hour: Int) -> String { hour12 ? gutter(hour: hour) : String(format: "%02d", hour) }
}
