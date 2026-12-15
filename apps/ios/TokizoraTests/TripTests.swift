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

@MainActor
final class DayNoteTests: XCTestCase {
    func testNotesAreSavedTrimmedLimitedAndDeletedWhenEmptied() throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: SnapshotFile(url: folder.appending(path: "t.json")), locale: { DeviceLocale() })
        let day = store.today
        func notes() -> [DayNote] { store.day(day, hourHeight: 64, seamHeight: 36)?.dayNotes ?? [] }

        store.saveNote(nil, on: day, text: "   ")
        XCTAssertTrue(notes().isEmpty, "empty text makes no note")
        store.saveNote(nil, on: day, text: " Rain " + String(repeating: "x", count: 300))
        XCTAssertEqual(notes().count, 1)
        XCTAssertEqual(notes()[0].text.count, CalendarStore.noteLimit)
        XCTAssertTrue(notes()[0].text.hasPrefix("Rain x"))
        store.saveNote(notes()[0], on: day, text: "")
        XCTAssertTrue(notes().isEmpty)
        XCTAssertEqual(noteCount(1), "1 note")
        XCTAssertEqual(noteCount(2), "2 notes")
        XCTAssertNil(noteCount(0))
    }
}

final class CopiesTests: XCTestCase {
    func testTheSameEventInTwoCalendarsShowsOnceUntilEveryCopyIsAsked() throws {
        let engine = Engine()
        _ = try engine.saveLayer(Layer(id: "work", name: "Work"))
        let start = "2099-04-02T10:00:00Z", end = "2099-04-02T11:00:00Z"
        let mine = CalendarItem(id: "a", title: "Standup", timeMode: .fixedUtc(startUtc: start, endUtc: end))
        var theirs = mine
        theirs.id = "b"
        theirs.calendarId = "work"
        _ = try engine.save(mine)
        _ = try engine.save(theirs)
        let quiet = Engine.QuietConfig(collapsed: false, pxPerHour: 64, seamPx: 36)
        func shown() throws -> [TimedItem] { try engine.day("2099-04-02", tz: "UTC", quiet: quiet).timedItems }
        XCTAssertEqual(try shown().count, 1)
        XCTAssertEqual(try shown().first?.item.copies.map(\.calendarName).count, 1)
        var preferences = try engine.preferences()
        preferences.showEveryCopy = true
        _ = try engine.setPreferences(preferences)
        XCTAssertEqual(try shown().count, 2)
    }
}
