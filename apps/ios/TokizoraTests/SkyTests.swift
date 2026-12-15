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

    func testBandsLandOnTheirDayInTheViewZone() {
        func band(_ kind: SkyDay.Band.Kind, _ start: String, _ end: String) -> SkyDay.Band {
            let json = #"{"kind":"\#(kind.rawValue)","name":"x","isMorning":true,"startUtc":"\#(start)","endUtc":"\#(end)","startLabel":"","endLabel":""}"#
            return try! JSONDecoder().decode(SkyDay.Band.self, from: Data(json.utf8))
        }
        let tokyo = TimeZone(identifier: "Asia/Tokyo")!
        let bands = [band(.golden, "2026-12-21T21:30:00Z", "2026-12-21T22:10:00Z"), band(.blue, "2026-12-22T14:00:00Z", "2026-12-22T15:30:00Z"), band(.astronomical, "2026-12-20T01:00:00Z", "2026-12-20T02:00:00Z")]
        // 06:30-07:10 on the 22nd in Tokyo; 23:00 to 00:30 across midnight; the third is on another day.
        XCTAssertEqual(SkyBandMarks.marks(bands, on: "2026-12-22", zone: tokyo), [.init(kind: .golden, from: 390, to: 430), .init(kind: .blue, from: 1380, to: 1440)])
    }
}
