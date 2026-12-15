import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class TripTests: XCTestCase {
    private func store() -> (CalendarStore, URL) {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return (CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: SnapshotFile(url: folder.appending(path: "t.json")), locale: { DeviceLocale() }), folder)
    }

    func testTripsThatAreOverStayOutAndOneItemCanBeAddedToATrip() {
        let (store, folder) = store()
        defer { try? FileManager.default.removeItem(at: folder) }
        let day = { CivilTime.addDays(store.today, $0) }
        var trip = CalendarItem(id: "trip", title: "Kyoto", timeMode: .allDay(startDate: day(3), endDate: day(6)))
        trip.kind = .context
        var old = CalendarItem(id: "old", title: "Oslo", timeMode: .allDay(startDate: day(-9), endDate: day(-6)))
        old.kind = .context
        let dinner = CalendarItem(id: "dinner", title: "Dinner", timeMode: .allDay(startDate: day(1), endDate: day(1)))
        for item in [trip, old, dinner] { XCTAssertTrue(store.save(item)) }

        XCTAssertEqual(store.trips().map(\.id), ["trip"])
        XCTAssertEqual(store.trips(including: "old").map(\.id).sorted(), ["old", "trip"])
        XCTAssertEqual(store.tripCandidates(for: "trip").map(\.item.id), ["dinner"], "trips are not candidates")

        XCTAssertTrue(store.addToTrip(dinner, "trip"))
        XCTAssertEqual(store.stored("dinner")?.tripId, "trip")
        XCTAssertTrue(store.tripCandidates(for: "trip").isEmpty)
        XCTAssertTrue(store.tripText("trip", .text)?.text.contains("Kyoto") == true)
        XCTAssertTrue(store.tripText("trip", .markdown)?.fileName.hasSuffix(".md") == true)
    }
}
