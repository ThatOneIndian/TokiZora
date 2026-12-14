import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class SkyTests: XCTestCase {
    private func store() -> CalendarStore {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: SnapshotFile(url: folder.appending(path: "t.json")), locale: { DeviceLocale() })
    }

    func testNothingIsShownUntilACityIsChosenAndThenItIsAsked() {
        let store = store()
        XCTAssertNil(store.sky("2026-12-22"))
        XCTAssertNil(store.skyCity)
        XCTAssertFalse(store.skyCities.isEmpty)
        let tokyo = store.skyCities.first { $0.name == "Tokyo" }!
        XCTAssertTrue(store.setSkyCity(tokyo.id))
        XCTAssertEqual(store.skyCity?.id, tokyo.id)
        let day = store.sky("2026-12-22")
        XCTAssertNotNil(day?.sunriseLabel)
        XCTAssertFalse(store.skyIsSouthern)
        // The next day is in what was asked for already, and a change of city starts over.
        XCTAssertEqual(store.sky("2026-12-23")?.date, "2026-12-23")
        let sydney = store.skyCities.first { $0.name == "Sydney" }!
        store.setSkyCity(sydney.id)
        XCTAssertTrue(store.skyIsSouthern)
        XCTAssertNotEqual(store.sky("2026-12-22")?.sunriseLabel, day?.sunriseLabel)
        store.setSkyCity(nil)
        XCTAssertNil(store.sky("2026-12-22"))
    }

    func testTheSpokenLabelNamesThePhaseTheLightAndTheSun() throws {
        let store = store()
        store.setSkyCity(store.skyCities.first { $0.name == "Tokyo" }!.id)
        let spoken = try XCTUnwrap(store.sky("2026-12-22")).spoken
        XCTAssertTrue(spoken.contains("% lit. Sunrise "), spoken)
        XCTAssertTrue(spoken.hasSuffix("."), spoken)
    }
}
