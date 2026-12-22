import Observation
import TokizoraCoreKit
import UIKit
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
    /// The calendar the buttons on an alert change.
    @ObservationIgnored weak var store: CalendarStore?

    private static let category = "event"
    private static let urgentCategory = "urgent"
    private static let snoozeAction = "snooze"
    private static let dismissAction = "dismiss"
    private static let snoozePrefix = "snooze-"
    /// An urgent alert is sent again each minute, this many times, until it is answered.
    static let repeats = 5
    /// iOS holds 64; the last one is for "Open Tokizora to keep your alerts coming".
    private static let capacity = 63
    private static let latePrefix = "late-"
    static let lateMinutes = [15, 30]

    /// Call before the app finishes launching, or the tap that launched it is lost.
    func listen() {
        center.delegate = self
        // Needs an unlocked phone: the calendar can't be read otherwise.
        let late = Self.lateMinutes.map {
            UNNotificationAction(identifier: Self.latePrefix + String($0), title: "Running \($0) min late", options: .authenticationRequired,
                                 icon: UNNotificationActionIcon(systemImageName: "clock.arrow.circlepath"))
        }
        let snooze = UNNotificationAction(identifier: Self.snoozeAction, title: "Snooze 5 min", options: [])
        let dismiss = UNNotificationAction(identifier: Self.dismissAction, title: "Dismiss", options: [.destructive])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: Self.category, actions: late, intentIdentifiers: []),
            UNNotificationCategory(identifier: Self.urgentCategory, actions: [snooze, dismiss, late[0]], intentIdentifiers: []),
        ])
    }

    static func lateMinutes(_ action: String) -> Int? {
        action.hasPrefix(latePrefix) ? Int(action.dropFirst(latePrefix.count)) : nil
    }

    /// Moves the rest of the day from an alert, then says so, since the app itself isn't on screen.
    func runningLate(for start: Date, by minutes: Int) async {
        guard let store else { return }
        let run = store.runLate(for: start, by: minutes)
        await sync(store)
        if UIApplication.shared.applicationState == .active { return } // The app shows its own message.
        let content = UNMutableNotificationContent()
        content.title = run?.summary ?? "That couldn’t be moved"
        content.body = run?.result == nil ? "Open Tokizora to change your day." : "Open Tokizora to undo."
        try? await center.add(UNNotificationRequest(identifier: "moved", content: content, trigger: nil))
    }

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
        center.removePendingNotificationRequests(withIdentifiers: waiting.filter { !wanted.contains($0) && !$0.hasPrefix(Self.snoozePrefix) })
        for request in requests { center.add(request) }
    }

    static func requests(for alerts: [EventAlert], zone: TimeZone, followsPhone: Bool, now: Date = .now) -> [UNNotificationRequest] {
        let ahead = alerts.filter { $0.fireDate > now }
        var requests: [UNNotificationRequest] = []
        var included = 0
        for alert in ahead {
            let cost = alert.isUrgent ? 1 + repeats : 1
            guard included < limit, requests.count + cost <= capacity else { break }
            included += 1
            // A floating event follows the phone to a new time zone even if the app stays closed.
            let floats = alert.isFloating && followsPhone
            func trigger(_ date: Date) -> UNCalendarNotificationTrigger {
                var when = CivilTime.calendar(floats ? zone : CivilTime.utc)
                    .dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
                if !floats { when.timeZone = CivilTime.utc }
                return UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            }
            requests.append(UNNotificationRequest(identifier: alert.key, content: content(alert), trigger: trigger(alert.fireDate)))
            guard alert.isUrgent else { continue }
            for again in 1...repeats {
                requests.append(UNNotificationRequest(identifier: repeatId(alert.key, again), content: content(alert),
                                                      trigger: trigger(alert.fireDate.addingTimeInterval(Double(again) * 60))))
            }
        }
        // More than iOS will hold: say so when they run out instead of going quiet.
        if ahead.count > included {
            let content = UNMutableNotificationContent()
            content.title = "Open Tokizora to keep your alerts coming"
            content.body = "\(Device.name) only holds a limited number of upcoming alerts."
            content.sound = .default
            let wait = ahead[included].fireDate.timeIntervalSince(now)
            requests.append(UNNotificationRequest(identifier: moreId, content: content,
                                                  trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
        }
        return requests
    }

    static func repeatId(_ key: String, _ again: Int) -> String { "\(key)~again\(again)" }

    /// An urgent alert rings like an alarm: time-sensitive, the long ringtone, Snooze and Dismiss.
    static func content(_ alert: EventAlert) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = alert.title
        content.body = body(alert)
        content.sound = alert.isUrgent ? .defaultRingtone : .default
        content.threadIdentifier = "events"
        content.categoryIdentifier = alert.isUrgent ? urgentCategory : category
        if alert.isUrgent { content.interruptionLevel = .timeSensitive }
        content.userInfo = ["occurrenceId": alert.occurrenceId, "startMs": alert.startMs, "key": alert.key, "urgent": alert.isUrgent]
        return content
    }

    /// Any answer stops the repeats of that alert, here and in the list.
    private func stopRepeats(of key: String) {
        let ids = (1...Self.repeats).map { Self.repeatId(key, $0) }
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids + [key])
    }

    /// Rings once more in 5 minutes, without repeats of its own.
    private func snooze(_ content: UNNotificationContent, key: String) async {
        try? await center.add(UNNotificationRequest(identifier: Self.snoozePrefix + key, content: content,
                                                    trigger: UNTimeIntervalNotificationTrigger(timeInterval: 300, repeats: false)))
    }

    private static func wait(_ minutes: Int) -> String {
        guard minutes >= 1440 else { return CivilTime.duration(minutes) }
        let (days, rest) = (minutes / 1440, minutes % 1440)
        return "\(days) \(days == 1 ? "day" : "days")" + (rest == 0 ? "" : " \(CivilTime.duration(rest))")
    }

    /// Minutes until the start instead of a clock time: the text is written days ahead and the
    /// phone may be in another time zone by then.
    static func body(_ alert: EventAlert) -> String {
        let minutes = Int((alert.startMs - alert.fireAtMs) / 60_000)
        return [alert.leadText, minutes == 0 ? "Starting now" : "Starts in \(wait(minutes))", alert.location]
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
        let action = response.actionIdentifier
        let key = info["key"] as? String
        let content = response.notification.request.content
        DispatchQueue.main.async {
            if let key { self.stopRepeats(of: key) }
            if action == Self.snoozeAction, let key { Task { await self.snooze(content, key: key); done() }; return }
            if action == Self.dismissAction || action == UNNotificationDismissActionIdentifier { return done() }
            guard let id, let start = start.map({ Date(timeIntervalSince1970: Double($0) / 1000) }) else { return done() }
            guard let minutes = Self.lateMinutes(action) else {
                self.opened = Opened(occurrenceId: id, start: start)
                return done()
            }
            Task {
                await self.runningLate(for: start, by: minutes)
                done()
            }
        }
    }
}
