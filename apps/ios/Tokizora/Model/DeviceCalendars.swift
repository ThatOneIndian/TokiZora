import EventKit
import Foundation
import Observation
import TokizoraCoreKit
import UIKit

/// The calendars of the iPhone's own Calendar app, Google and iCloud ones included, shown next to
/// Tokizora's. They are only read, and nothing of them is saved.
@MainActor @Observable
final class DeviceCalendars {
    struct Info: Identifiable, Equatable, Sendable {
        var id, name, account: String
        var colorHex: String?
    }

    private(set) var calendars: [Info] = []
    private(set) var access = EKEventStore.authorizationStatus(for: .event)
    /// Goes up when another app changes a calendar.
    private(set) var changes = 0

    let events = EKEventStore()
    @ObservationIgnored private var observer: NSObjectProtocol?

    var isAllowed: Bool { access == .fullAccess }
    /// The system asks only once; after a no, the way back is in iPhone Settings.
    var isBlocked: Bool { access == .denied || access == .restricted || access == .writeOnly }

    init() {
        observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: events, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.changes += 1 }
        }
    }

    @discardableResult
    func requestAccess() async -> Bool {
        if access == .notDetermined {
            _ = try? await events.requestFullAccessToEvents()
            events.reset()
        }
        access = EKEventStore.authorizationStatus(for: .event)
        return isAllowed
    }

    /// Reads everything from a year ago to two years ahead into `store`.
    func sync(_ store: CalendarStore, now: Date = .now) async {
        access = EKEventStore.authorizationStatus(for: .event)
        guard store.settings.deviceCalendarsOn, isAllowed else {
            calendars = []
            return store.setDevice(DeviceContent())
        }
        let (hidden, zone) = (store.settings.hiddenDeviceCalendars, store.settings.deviceZone)
        let (infos, content) = await Task.detached { Self.read(hidden: hidden, zone: zone, now: now) }.value
        guard !Task.isCancelled else { return }
        calendars = infos
        store.setDevice(content)
    }

    /// The event behind an id made by `item`.
    func event(_ id: String) -> EKEvent? {
        guard let at = id.lastIndex(of: "@"), let seconds = TimeInterval(id[id.index(after: at)...]) else { return nil }
        let key = String(id[..<at].dropFirst(DeviceContent.prefix.count))
        let start = Date(timeIntervalSince1970: seconds)
        let nearby = events.predicateForEvents(withStart: start, end: start.addingTimeInterval(60), calendars: nil)
        return events.events(matching: nearby).first { $0.calendarItemIdentifier == key && abs($0.startDate.timeIntervalSince(start)) < 1 }
    }

    // MARK: Reading

    nonisolated private static func read(hidden: Set<String>, zone: TimeZone, now: Date) -> ([Info], DeviceContent) {
        // Its own store: this runs away from the main thread.
        let events = EKEventStore()
        let all = events.calendars(for: .event)
        let infos = all.map { Info(id: $0.calendarIdentifier, name: $0.title, account: $0.source?.title ?? "", colorHex: hex($0.cgColor)) }
            .sorted { ($0.account, $0.name) < ($1.account, $1.name) }
        var content = DeviceContent()
        content.calendars = infos.filter { !hidden.contains($0.id) }
            .map { Layer(id: DeviceContent.prefix + $0.id, name: $0.name, colorHex: $0.colorHex) }
        let shown = all.filter { !hidden.contains($0.calendarIdentifier) }
        guard !shown.isEmpty else { return (infos, content) }
        // EventKit gives repeating events one by one here.
        let range = events.predicateForEvents(withStart: now.addingTimeInterval(-365 * 86_400), end: now.addingTimeInterval(730 * 86_400), calendars: shown)
        content.events = events.events(matching: range).compactMap { item($0, zone: zone) }
        return (infos, content)
    }

    /// Nil for what is called off or was declined.
    nonisolated static func item(_ event: EKEvent, zone: TimeZone) -> CalendarItem? {
        guard let start = event.startDate, let end = event.endDate, event.status != .canceled,
              event.attendees?.contains(where: { $0.isCurrentUser && $0.participantStatus == .declined }) != true else { return nil }
        let time: TimeMode
        if event.isAllDay {
            // The end is the last second of the last day, or the midnight after it.
            let last = max(start, end.addingTimeInterval(-1))
            time = .allDay(startDate: CivilTime.day(start, in: zone), endDate: CivilTime.day(last, in: zone))
        } else if event.timeZone == nil {
            time = .floatingLocal(startLocal: CivilTime.local(start, in: zone), endLocal: CivilTime.local(max(start, end), in: zone), originTz: nil)
        } else {
            time = .fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(max(start, end)))
        }
        var item = CalendarItem(id: "\(DeviceContent.prefix)\(event.calendarItemIdentifier)@\(Int(start.timeIntervalSince1970))", title: event.title ?? "", timeMode: time)
        item.calendarId = DeviceContent.prefix + (event.calendar?.calendarIdentifier ?? "")
        item.location = event.location ?? ""
        item.notes = event.notes ?? ""
        return item
    }

    nonisolated private static func hex(_ color: CGColor?) -> String? {
        guard let rgb = color?.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil)?.components, rgb.count >= 3 else { return nil }
        let parts = rgb.prefix(3).map { Int((min(max($0, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", parts[0], parts[1], parts[2])
    }
}

extension CalendarItem {
    /// From the phone's own calendar: shown here, changed there.
    var isFromDevice: Bool { id.hasPrefix(DeviceContent.prefix) }
}
