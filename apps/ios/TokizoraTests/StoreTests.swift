import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class StoreTests: XCTestCase {
    private var folder: URL!
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }

    override func setUp() async throws {
        folder = .temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: file)
    }

    func testChangesSurviveARelaunchAndUndoIsSavedToo() {
        let first = store()
        XCTAssertTrue(first.save(CalendarItem(id: "a", kind: .task, title: "Book tickets")))
        XCTAssertTrue(first.save(CalendarItem(id: "b", kind: .task, title: "Pack")))
        first.undo()
        XCTAssertEqual(first.toast?.action, .redo)
        XCTAssertEqual(store().unscheduled.map(\.title), ["Book tickets"])
    }

    func testADamagedCalendarIsKeptAside() throws {
        try file.write("{ not a calendar")
        let store = store()
        XCTAssertTrue(store.isReady)
        XCTAssertEqual(store.toast?.isError, true)
        XCTAssertTrue(store.save(CalendarItem(id: "a", kind: .task, title: "New")))
        let kept = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.contains("damaged") }
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual(try String(contentsOf: folder.appending(path: kept[0]), encoding: .utf8), "{ not a calendar")
    }

    func testAnUnreadableCalendarIsNeverOverwritten() throws {
        // A folder in the file's place: it exists but cannot be read, like a locked phone.
        try FileManager.default.createDirectory(at: file.url, withIntermediateDirectories: true)
        let store = store()
        XCTAssertFalse(store.isReady)
        XCTAssertFalse(store.save(CalendarItem(id: "a", title: "x")))
        try FileManager.default.removeItem(at: file.url)
        store.load()
        XCTAssertTrue(store.isReady)
    }

    func testRejectedChangesExplainThemselves() {
        let store = store()
        XCTAssertFalse(store.removeSeries(of: CalendarItem(id: "ghost")))
        XCTAssertEqual(store.toast?.text, "That item no longer exists.")
    }
}
