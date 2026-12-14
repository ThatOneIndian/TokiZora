import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class FlyerScanTests: XCTestCase {
    private func store() -> CalendarStore {
        CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                      file: SnapshotFile(url: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")), locale: { DeviceLocale() })
    }

    func testTheWordsOfADrawnPictureAreReadOnTheDevice() async {
        let text = await TextRecognizer.recognize(TestPicture.make("flyer"))
        XCTAssertTrue(text.contains("Concert"), text)
        XCTAssertTrue(text.contains("December"), text)
    }

    func testDraftsComeFromTheTextWithFreshIdsAndNothingIsSaved() async throws {
        let store = store()
        let text = await TextRecognizer.recognize(TestPicture.make("flyer"))
        let drafts = store.findEvents(in: text)
        XCTAssertEqual(drafts.count, 1, text)
        XCTAssertTrue(drafts[0].id.hasPrefix("scan-"))
        XCTAssertTrue(drafts[0].title.contains("Concert"), drafts[0].title)
        XCTAssertTrue(store.range(from: "2000-01-01", to: "2100-01-01")?.days.flatMap(\.timedItems).isEmpty ?? false)
        XCTAssertTrue(store.findEvents(in: "Hello there").isEmpty)
    }

    func testTickedDraftsAreAddedAsOneUndoStep() {
        let store = store()
        let a = store.findEvents(in: "Concert Friday December 18 at 7pm")
        let b = store.findEvents(in: "Class Saturday December 19 at 9am")
        XCTAssertEqual(a.count + b.count, 2)
        XCTAssertTrue(store.add(a + b))
        XCTAssertEqual(store.range(from: "2026-12-01", to: "2027-12-31")?.days.flatMap(\.timedItems).count, 2)
        store.undo()
        XCTAssertTrue(store.range(from: "2026-12-01", to: "2027-12-31")?.days.flatMap(\.timedItems).isEmpty ?? false)
    }
}
