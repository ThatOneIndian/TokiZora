import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class CountdownTests: XCTestCase {
    func testTheWordsForTheDaysLeft() {
        XCTAssertEqual([0, 1, 2, 12].map(CountdownLine.phrase), ["Today", "Tomorrow", "in 2 days", "in 12 days"])
        XCTAssertEqual([0, 1, 12].map(CountdownLine.short), ["Today", "Tomorrow", "12 days"])
        XCTAssertEqual(CountdownLine.big(days: 12).number, "12")
        XCTAssertEqual(CountdownLine.big(days: 1).unit, "day")
        XCTAssertNil(CountdownLine.big(days: 0).unit)
    }

    func testTheDaysAreWorkedOutFromTheDateAtEachMidnight() {
        let trip = CountdownLine(id: "trip", title: "Japan trip", date: "2026-12-25")
        XCTAssertEqual(["2026-12-13", "2026-12-24", "2026-12-25", "2026-12-26"].map(trip.days), [12, 1, 0, -1])
        // The new year and a leap day do not matter: the dates are zone-free.
        XCTAssertEqual(CountdownLine(id: "a", title: "a", date: "2028-03-01").days(on: "2028-02-27"), 3)
    }

    func testTheNextOneSkipsWhatIsOver() {
        let lines = [("a", "2026-12-14"), ("b", "2026-12-20")].map { CountdownLine(id: $0, title: $0, date: $1) }
        XCTAssertEqual(CountdownLine.next(of: lines, on: "2026-12-14")?.id, "a")
        XCTAssertEqual(CountdownLine.next(of: lines, on: "2026-12-15")?.id, "b")
        XCTAssertNil(CountdownLine.next(of: lines, on: "2026-12-21"))
    }

    private func store() -> CalendarStore {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: SnapshotFile(url: folder.appending(path: "t.json")), locale: { DeviceLocale() })
    }

    private func trip(_ store: CalendarStore, from offset: Int, for days: Int = 3) -> CalendarItem {
        var trip = CalendarItem(id: "trip", title: "Kyoto", timeMode: .allDay(startDate: CivilTime.addDays(store.today, offset), endDate: CivilTime.addDays(store.today, offset + days)))
        trip.kind = .context
        return trip
    }

    func testATripSaysHowFarAwayItIsAndASingleEventDoesNot() {
        let store = store()
        for (offset, phrase) in [(12, "in 12 days"), (1, "Tomorrow"), (0, "Today")] {
            let item = trip(store, from: offset)
            XCTAssertTrue(store.save(item))
            XCTAssertEqual(store.countdownPhrase(item), phrase)
        }
        // Underway, or a plain event the user did not mark: nothing to wait for.
        let underway = trip(store, from: -2)
        XCTAssertTrue(store.save(underway))
        XCTAssertNil(store.countdownPhrase(underway))
        let dentist = CalendarItem(id: "dentist", title: "Dentist", timeMode: .allDay(startDate: CivilTime.addDays(store.today, 3), endDate: CivilTime.addDays(store.today, 3)))
        XCTAssertTrue(store.save(dentist))
        XCTAssertNil(store.countdownPhrase(dentist))
    }

    func testTurningTheCountdownOffRemovesIt() {
        let store = store()
        var item = trip(store, from: 5)
        XCTAssertTrue(store.save(item))
        XCTAssertEqual(store.countdownPhrase(item), "in 5 days")
        item.countdown = false
        XCTAssertTrue(store.save(item))
        XCTAssertNil(store.countdownPhrase(item))
    }
}
