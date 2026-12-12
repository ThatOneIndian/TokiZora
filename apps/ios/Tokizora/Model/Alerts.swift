import Observation
import TokizoraCoreKit
import UserNotifications

/// Event alerts as iPhone notifications. iOS delivers them while the app is closed, so they are
/// scheduled ahead and rescheduled after every change.
@MainActor @Observable
final class Alerts: NSObject {
    struct Opened: Equatable {
        var occurrenceId: String
        var start: Date
    }

    /// Alerts are on but iOS will not show them.
    private(set) var isBlocked = false
    /// An alert the user tapped, until the app has shown its event.
    var opened: Opened?

    /// iOS keeps at most 64 waiting notifications per app.
    static let limit = 60
    static let days = 60
    private static let moreId = "open-to-continue"

    @ObservationIgnored private let center = UNUserNotificationCenter.current()

    /// Call before the app finishes launching, or the tap that launched it is lost.
    func listen() { center.delegate = self }

    /// Everything that changes what should be scheduled.
    struct Trigger: Equatable {
        var revision: Int
        var isOn: Bool
        var lead: Int
        var zone: String
        var followsPhone: Bool
        var isActive: Bool
    }

    func sync(_ store: CalendarStore) async {
        let settings = store.settings
        if settings.alertsOn, await center.notificationSettings().authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
        let status = await center.notificationSettings().authorizationStatus
        let waiting = await center.pendingNotificationRequests().map(\.identifier)
        // A newer change has its own sync. No suspension below, so two never interleave.
        guard !Task.isCancelled else { return }
        isBlocked = settings.alertsOn && status == .denied

        var requests: [UNNotificationRequest] = []
        if settings.alertsOn {
            // Not readable yet (locked phone): keep what is scheduled.
            guard let alerts = store.alerts(leadMin: settings.alertLead, days: Self.days) else { return }
            requests = Self.requests(for: alerts, zone: settings.viewZone,
                                     followsPhone: settings.fixedZone == nil)
        }
        replace(waiting, with: requests)
    }

    private func replace(_ waiting: [String], with requests: [UNNotificationRequest]) {
        let wanted = Set(requests.map(\.identifier))
        center.removePendingNotificationRequests(withIdentifiers: waiting.filter { !wanted.contains($0) })
        for request in requests { center.add(request) }
    }

    static func requests(for alerts: [EventAlert], zone: TimeZone, followsPhone: Bool, now: Date = .now) -> [UNNotificationRequest] {
        let ahead = alerts.filter { $0.fireDate > now }
        var requests = ahead.prefix(limit).map { alert in
            let content = UNMutableNotificationContent()
            content.title = alert.title
            content.body = body(alert)
            content.sound = .default
            content.threadIdentifier = "events"
            content.userInfo = ["occurrenceId": alert.occurrenceId, "startMs": alert.startMs]
            // A floating event follows the phone to a new time zone even if the app stays closed.
            let floats = alert.isFloating && followsPhone
            var when = CivilTime.calendar(floats ? zone : CivilTime.utc)
                .dateComponents([.year, .month, .day, .hour, .minute, .second], from: alert.fireDate)
            if !floats { when.timeZone = CivilTime.utc }
            return UNNotificationRequest(identifier: alert.key, content: content,
                                         trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
        }
        // More than iOS will hold: say so when they run out instead of going quiet.
        if ahead.count > limit {
            let content = UNMutableNotificationContent()
            content.title = "Open Tokizora to keep your alerts coming"
            content.body = "iPhone only holds a limited number of upcoming alerts."
            content.sound = .default
            let wait = ahead[limit].fireDate.timeIntervalSince(now)
            requests.append(UNNotificationRequest(identifier: moreId, content: content,
                                                  trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
        }
        return requests
    }

    /// Minutes until the start instead of a clock time: the text is written days ahead and the
    /// phone may be in another time zone by then.
    static func body(_ alert: EventAlert) -> String {
        let minutes = Int((alert.startMs - alert.fireAtMs) / 60_000)
        return [alert.leadText, minutes == 0 ? "Starting now" : "Starts in \(CivilTime.duration(minutes))", alert.location]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

extension EventAlert {
    var fireDate: Date { Date(timeIntervalSince1970: Double(fireAtMs) / 1000) }
}

/// Completion-handler forms on purpose: the `async` ones report back off the main thread, and UIKit
/// aborts the app when an alert is opened.
extension Alerts: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler done: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let id = info["occurrenceId"] as? String
        let start = info["startMs"] as? Int64
        DispatchQueue.main.async {
            if let id, let start { self.opened = Opened(occurrenceId: id, start: Date(timeIntervalSince1970: Double(start) / 1000)) }
            done()
        }
    }
}
