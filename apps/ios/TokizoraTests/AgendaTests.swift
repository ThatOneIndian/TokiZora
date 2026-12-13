import TokizoraCoreKit
import XCTest
@testable import Tokizora

/// Same cases as AgendaTest.kt in the Android app.
final class AgendaTests: XCTestCase {
    func testTheWidgetShowsWhatIsLeftOfTodayThenTomorrow() throws {
        let engine = Engine()
        func event(_ id: String, _ start: String, _ end: String, done: Bool = false) throws {
            var item = CalendarItem(id: id, title: id, timeMode: .fixedUtc(startUtc: start, endUtc: end))
            item.isCompleted = done
            _ = try engine.save(item)
        }
        var trip = CalendarItem(id: "trip", title: "Kyoto", timeMode: .allDay(startDate: "2026-12-11", endDate: "2026-12-14"))
        trip.kind = .context
        _ = try engine.save(trip)
        try event("Standup", "2026-12-12T09:00:00Z", "2026-12-12T09:15:00Z")
        try event("Review", "2026-12-12T10:00:00Z", "2026-12-12T11:00:00Z")
        try event("Done", "2026-12-12T12:00:00Z", "2026-12-12T13:00:00Z", done: true)
        try event("Night train", "2026-12-12T22:00:00Z", "2026-12-13T06:00:00Z")
        try event("Museum", "2026-12-13T10:00:00Z", "2026-12-13T12:00:00Z")

        func agenda(_ minute: Int) throws -> Agenda {
            Agenda(days: try engine.range("2026-12-12", "2026-12-13", tz: "UTC").days, today: "2026-12-12", minute: minute)
        }
        let morning = try agenda(10 * 60 + 30)
        XCTAssertEqual(morning.lines.map { "\($0.date.suffix(2)) \($0.time) \($0.title)" },
                       ["12 All day ✦ Kyoto", "12 10:00 Review", "12 22:00 Night train", "13 10:00 Museum"])
        XCTAssertEqual(morning.endings, [660, 1440])
        XCTAssertEqual(try agenda(23 * 60).lines.map(\.title), ["✦ Kyoto", "Night train", "Museum"])
    }

    func testAWidgetLineOpensItsEventAndOtherLinksDoNot() {
        let start = Date(timeIntervalSince1970: 1_797_000_000)
        let link = WidgetLink.event(from: WidgetLink.event("gym::2026-12-13T10:00:00Z&x=1", start: start))
        XCTAssertEqual(link?.id, "gym::2026-12-13T10:00:00Z&x=1")
        XCTAssertEqual(link?.start, start)
        XCTAssertNil(WidgetLink.event(from: WidgetLink.add))
        XCTAssertEqual(WidgetLink.day(from: WidgetLink.day("2026-12-13")), "2026-12-13")
        XCTAssertNil(WidgetLink.day(from: WidgetLink.event("gym", start: start)))
        XCTAssertNil(WidgetLink.event(from: WidgetLink.day("2026-12-13")))
        XCTAssertNil(WidgetLink.day(from: URL(string: "tokizora-widget://day?date=tomorrow")!))
        XCTAssertNil(WidgetLink.event(from: URL(string: "https://example.com/?id=gym&start=1")!))
    }
}
