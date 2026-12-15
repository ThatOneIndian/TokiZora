import XCTest
import TokizoraCoreKit
import UserNotifications
@testable import Tokizora

@MainActor
final class AlertTests: XCTestCase {
    private let la = TimeZone(identifier: "America/Los_Angeles")!
    private let now = CivilTime.parseInstant("2026-12-12T15:00:00Z")!

    private func alert(_ id: String, fire: String, start: String, floating: Bool = false, urgent: Bool = false) -> EventAlert {
        func ms(_ text: String) -> Int64 { Int64(CivilTime.parseInstant(text)!.timeIntervalSince1970 * 1000) }
        let json: [String: Any] = ["key": "\(id)@\(start)", "occurrenceId": id, "title": id, "location": "", "startsAt": "10:00",
                                   "isFloating": floating, "fireAtMs": ms(fire), "startMs": ms(start), "isUrgent": urgent]
        return try! JSONDecoder().decode(EventAlert.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func components(_ request: UNNotificationRequest) -> DateComponents? {
        (request.trigger as? UNCalendarNotificationTrigger)?.dateComponents
    }

    func testTheEngineSaysWhenToLeave() throws {
        let engine = Engine()
        let start = Date.now.addingTimeInterval(3 * 3600)
        var item = CalendarItem(id: "dentist", title: "Dentist", timeMode: .fixedUtc(startUtc: CivilTime.instant(start), endUtc: CivilTime.instant(start.addingTimeInterval(3600))))
        item.buffers = Buffers(prepMin: 10, travelMin: 20)
        item.location = "Main St"
        _ = try engine.create(item)
        let alert = try XCTUnwrap(engine.alerts(tz: la.identifier, leadMin: 5, days: 2).first)
        XCTAssertEqual(alert.startMs - alert.fireAtMs, 35 * 60_000)
        XCTAssertEqual(Alerts.body(alert), "Time to leave soon · 20 min travel · Starts in 35m · Main St")
    }

    func testPastMomentsAreSkippedAndFixedEventsKeepTheirInstant() throws {
        let requests = Alerts.requests(for: [
            alert("missed", fire: "2026-12-12T14:55:00Z", start: "2026-12-12T15:05:00Z"),
            alert("call", fire: "2026-12-12T17:55:00Z", start: "2026-12-12T18:00:00Z"),
        ], zone: la, followsPhone: true, now: now)
        XCTAssertEqual(requests.map(\.identifier), ["call@2026-12-12T18:00:00Z"])
        let when = try XCTUnwrap(components(requests[0]))
        XCTAssertEqual([when.hour, when.minute], [17, 55])
        XCTAssertEqual(when.timeZone?.secondsFromGMT(), 0)
    }

    func testFloatingEventsFollowThePhoneUnlessTheZoneIsFixed() throws {
        let breakfast = [alert("breakfast", fire: "2026-12-12T16:55:00Z", start: "2026-12-12T17:00:00Z", floating: true)]
        let following = try XCTUnwrap(components(Alerts.requests(for: breakfast, zone: la, followsPhone: true, now: now)[0]))
        XCTAssertEqual([following.hour, following.minute], [8, 55])
        XCTAssertNil(following.timeZone)
        let pinned = try XCTUnwrap(components(Alerts.requests(for: breakfast, zone: la, followsPhone: false, now: now)[0]))
        XCTAssertEqual(pinned.hour, 16)
        XCTAssertNotNil(pinned.timeZone)
    }

    func testAFullScheduleEndsWithAReminderInsteadOfSilence() {
        let many = (0..<80).map { i in
            let start = CivilTime.instant(now.addingTimeInterval(Double(i + 1) * 3600))
            return alert("e\(i)", fire: start, start: start)
        }
        let requests = Alerts.requests(for: many, zone: la, followsPhone: true, now: now)
        XCTAssertEqual(requests.count, Alerts.limit + 1)
        XCTAssertEqual((requests.last?.trigger as? UNTimeIntervalNotificationTrigger)?.timeInterval, 61 * 3600)
        XCTAssertEqual(Alerts.body(many[0]), "Starting now")
        XCTAssertEqual(Alerts.body(alert("trip", fire: "2026-12-12T15:30:00Z", start: "2026-12-13T16:30:00Z")), "Starts in 1 day 1h")
    }

    func testAnAlarmIsSentAgainEachMinuteAndNeverFillsTheLimit() throws {
        let one = Alerts.requests(for: [alert("wake", fire: "2026-12-12T17:55:00Z", start: "2026-12-12T18:00:00Z", urgent: true)], zone: la, followsPhone: true, now: now)
        XCTAssertEqual(one.map(\.identifier), ["wake@2026-12-12T18:00:00Z"] + (1...5).map { "wake@2026-12-12T18:00:00Z~again\($0)" })
        XCTAssertEqual(one[0].content.interruptionLevel, .timeSensitive)
        XCTAssertEqual(one[0].content.categoryIdentifier, "urgent")
        XCTAssertEqual(try XCTUnwrap(components(one[3])).minute, 58)
        let many = (0..<30).map { i in
            let start = CivilTime.instant(now.addingTimeInterval(Double(i + 1) * 3600))
            return alert("a\(i)", fire: start, start: start, urgent: true)
        }
        let requests = Alerts.requests(for: many, zone: la, followsPhone: true, now: now)
        XCTAssertLessThanOrEqual(requests.count, 64)
        XCTAssertEqual(requests.last?.identifier, "open-to-continue")
    }
}
