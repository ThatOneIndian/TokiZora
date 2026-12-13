import Foundation
import TokizoraCoreKit

/// Conversions between `Date` and the engine's text formats (`2026-12-12`, `2026-12-12T09:00:00`,
/// `2026-12-12T17:00:00Z`).
enum CivilTime {
    static let utc = TimeZone(identifier: "UTC")!

    static func day(_ date: Date, in tz: TimeZone) -> String { format(date, "yyyy-MM-dd", tz) }
    static func local(_ date: Date, in tz: TimeZone) -> String { format(date, "yyyy-MM-dd'T'HH:mm:ss", tz) }
    static func instant(_ date: Date) -> String { format(date, "yyyy-MM-dd'T'HH:mm:ss'Z'", utc) }

    static func parseDay(_ text: String, in tz: TimeZone = utc) -> Date? { parse(text, "yyyy-MM-dd", tz) }

    static func parseLocal(_ text: String, in tz: TimeZone) -> Date? {
        parse(String(text.prefix(19)), "yyyy-MM-dd'T'HH:mm:ss", tz) ?? parse(text, "yyyy-MM-dd'T'HH:mm", tz)
    }

    static func parseInstant(_ text: String) -> Date? {
        (try? Date(text, strategy: .iso8601)) ?? (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
    }

    static func addDays(_ day: String, _ delta: Int) -> String {
        guard let date = parseDay(day) else { return day }
        return self.day(date.addingTimeInterval(Double(delta) * 86_400), in: utc)
    }

    static func days(from start: String, to end: String) -> Int {
        guard let a = parseDay(start), let b = parseDay(end) else { return 0 }
        return Int((b.timeIntervalSince(a) / 86_400).rounded())
    }

    /// First day of the week containing `day`.
    static func weekStart(_ day: String, startingOn start: WeekStart) -> String {
        guard let date = parseDay(day) else { return day }
        let first = switch start { case .sunday: 1; case .monday: 2; case .saturday: 7 }
        return addDays(day, -((calendar(utc).component(.weekday, from: date) - first + 7) % 7))
    }

    /// First day of the month `delta` months after the one containing `day`.
    static func month(_ day: String, adding delta: Int = 0) -> String {
        guard let date = parseDay(String(day.prefix(7)) + "-01"), let moved = calendar(utc).date(byAdding: .month, value: delta, to: date) else { return day }
        return self.day(moved, in: utc)
    }

    static func minuteOfDay(_ date: Date, in tz: TimeZone) -> Int {
        let parts = calendar(tz).dateComponents([.hour, .minute], from: date)
        return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
    }

    /// Same wall clock in another zone: 09:00 in `from` becomes 09:00 in `to`.
    static func keepWallClock(_ date: Date, from: TimeZone, to: TimeZone) -> Date {
        parseLocal(local(date, in: from), in: to) ?? date
    }

    /// Text for people, e.g. `pattern: "EEEE, MMMM d"`. Day strings are zone-free, so read as UTC.
    static func title(_ day: String, _ pattern: String) -> String {
        guard let date = parseDay(day) else { return day }
        return format(date, pattern, utc)
    }

    /// `09:30`, always 24-hour: for building the engine's text formats, never for showing. What people
    /// read goes through `DeviceLocale.clock`.
    static func hhmm(minute: Int) -> String { String(format: "%02d:%02d", minute / 60, minute % 60) }

    static func duration(_ minutes: Int) -> String {
        let (h, m) = (minutes / 60, minutes % 60)
        return h == 0 ? "\(m)m" : m == 0 ? "\(h)h" : "\(h)h \(m)m"
    }

    static func calendar(_ tz: TimeZone, startingOn start: WeekStart? = nil) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = tz
        if let start { calendar.firstWeekday = switch start { case .sunday: 1; case .monday: 2; case .saturday: 7 } }
        return calendar
    }

    private static func formatter(_ pattern: String, _ tz: TimeZone) -> DateFormatter {
        let key = "\(pattern)|\(tz.identifier)" as NSString
        if let cached = cache.object(forKey: key) { return cached }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar(tz)
        formatter.timeZone = tz
        formatter.dateFormat = pattern
        cache.setObject(formatter, forKey: key)
        return formatter
    }

    private static func format(_ date: Date, _ pattern: String, _ tz: TimeZone) -> String { formatter(pattern, tz).string(from: date) }
    private static func parse(_ text: String, _ pattern: String, _ tz: TimeZone) -> Date? { formatter(pattern, tz).date(from: text) }
    nonisolated(unsafe) private static let cache = NSCache<NSString, DateFormatter>()
}
