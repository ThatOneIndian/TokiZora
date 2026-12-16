import Foundation
import TokizoraCoreKit
import WidgetKit

/// What the app hands to the home-screen widget: a copy of the calendar and how to show it. The
/// calendar itself stays in the app's own storage; the widget only ever reads this copy.
struct WidgetData: Codable {
    var snapshot: String
    var appearance: String
    /// `nil` follows the phone.
    var fixedZone: String?
    /// Events of the phone's own calendars, when they are shown.
    var device: DeviceContent?
    /// Tint busy days in the month; absent (an older copy) means yes.
    var shadeBusy: Bool?

    var zone: TimeZone { fixedZone.flatMap(TimeZone.init(identifier:)) ?? .current }

    /// The calendar as the app shows it, the phone's own events included. The widget process reads the
    /// phone's clock and week start itself, so it stays right when the app has not run since a change.
    func engine(locale: DeviceLocale = .current) throws -> Engine {
        let engine = try Engine(snapshot: snapshot)
        try engine.setDeviceLocale(hour12: locale.hour12, weekStart: locale.weekStart, timeZone: TimeZone.current.identifier)
        if let device { try engine.setDevice(device) }
        Outbox.standard?.apply(to: engine)
        return engine
    }

    private static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.hoshizora.tokizora.app")?.appending(path: "widget.json")
    }

    static func read() -> WidgetData? {
        url.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(WidgetData.self, from: $0) }
    }

    /// The widget is an extra: if this fails, the calendar is still saved.
    func publish() {
        guard let url = Self.url, let data = try? JSONEncoder().encode(self) else { return }
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        WidgetCenter.shared.reloadAllTimelines()
    }
}

/// Where a tap on the widget leads. Not a registered scheme, so other apps cannot send these.
enum WidgetLink {
    static let add = URL(string: "tokizora-widget://add")!

    static func day(_ date: String) -> URL { URL(string: "tokizora-widget://day?date=\(date)")! }

    static func day(from url: URL) -> String? {
        guard url.scheme == "tokizora-widget", url.host() == "day" else { return nil }
        let date = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "date" }?.value
        return date.flatMap { CivilTime.parseDay($0) == nil ? nil : $0 }
    }

    static func event(_ occurrenceId: String, start: Date) -> URL {
        var parts = URLComponents(string: "tokizora-widget://event")!
        parts.queryItems = [.init(name: "id", value: occurrenceId), .init(name: "start", value: String(Int(start.timeIntervalSince1970)))]
        return parts.url!
    }

    static func event(from url: URL) -> (id: String, start: Date)? {
        guard url.scheme == "tokizora-widget", let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let id = items.first(where: { $0.name == "id" })?.value,
              let start = items.first(where: { $0.name == "start" })?.value.flatMap(TimeInterval.init) else { return nil }
        return (id, Date(timeIntervalSince1970: start))
    }
}
