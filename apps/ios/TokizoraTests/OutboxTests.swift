import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class OutboxTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = .temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: folder.appending(path: "tokizora.json")), locale: { DeviceLocale() })
        store.outbox = Outbox(url: folder.appending(path: "outbox.json"))
        return store
    }

    private func task(_ id: String) -> CalendarItem { CalendarItem(id: id, kind: .task, title: "Book tickets") }

    func testEntriesAreKeptUntilRemoved() throws {
        let outbox = Outbox(url: folder.appending(path: "o.json"))
        XCTAssertTrue(outbox.read().isEmpty)
        let (a, b) = (Outbox.Entry(completeId: "x"), Outbox.Entry(item: task("n")))
        XCTAssertTrue(outbox.append(a) && outbox.append(b))
        XCTAssertEqual(outbox.read(), [a, b])
        outbox.remove([a.id])
        XCTAssertEqual(outbox.read(), [b])
    }

    func testSharedItemsAreTakenInAsOneUndoStepAndNeverTwice() throws {
        let store = store()
        let outbox = try XCTUnwrap(store.outbox)
        var items = [task("s1"), task("s2")]
        items[1].title = "Pack"
        for item in items { outbox.append(.init(item: item)) }
        store.takeInOutbox()
        XCTAssertEqual(store.unscheduled.count, 2)
        XCTAssertTrue(outbox.read().isEmpty, "removed once saved")
        XCTAssertEqual(store.toast?.text, "Added 2 items from Share.")
        // The same entry left behind by a crash between saving and removing is not added again.
        outbox.append(.init(item: items[0]))
        store.takeInOutbox()
        XCTAssertEqual(store.unscheduled.count, 2)
        XCTAssertTrue(outbox.read().isEmpty)
        store.undo()
        store.undo()
        XCTAssertEqual(store.unscheduled.count, 0, "two items, one step; the second undo has nothing to do")
    }

    func testATickFromTheWidgetCompletesTheTaskAndAGoneTaskIsDropped() throws {
        let store = store()
        XCTAssertTrue(store.save(task("t1")))
        let outbox = try XCTUnwrap(store.outbox)
        outbox.append(.init(completeId: "t1"))
        outbox.append(.init(completeId: "gone"))
        store.takeInOutbox()
        XCTAssertEqual(store.stored("t1")?.isCompleted, true)
        XCTAssertTrue(outbox.read().isEmpty)
    }

    func testTheWidgetsCopyShowsTheOutboxBeforeTheAppHasTakenItIn() throws {
        let engine = Engine()
        _ = try engine.create(task("t1"))
        let outbox = Outbox(url: folder.appending(path: "o.json"))
        outbox.append(.init(completeId: "t1"))
        outbox.append(.init(item: task("n1")))
        outbox.apply(to: engine)
        outbox.apply(to: engine) // Drawing twice changes nothing more.
        XCTAssertEqual(try engine.item("t1")?.isCompleted, true)
        XCTAssertNotNil(try engine.item("n1"))
        XCTAssertEqual(try engine.items().count, 2)
    }

    func testATickTheWidgetAlreadyShowedIsNotToggledBackByTheApp() throws {
        let store = store()
        XCTAssertTrue(store.save(task("t1")))
        let outbox = try XCTUnwrap(store.outbox)
        outbox.append(.init(completeId: "t1"))
        let copy = try Engine(snapshot: try XCTUnwrap(try? Engine().snapshot()))
        _ = try copy.create(task("t1"))
        outbox.apply(to: copy) // The widget's own copy.
        XCTAssertEqual(try copy.item("t1")?.isCompleted, true)
        store.takeInOutbox()
        store.takeInOutbox()
        XCTAssertEqual(store.stored("t1")?.isCompleted, true)
    }

    func testALinkGoesIntoTheNotesAndOnlyTasksThatStandAloneCanBeTicked() throws {
        let engine = Engine()
        let parsed = try engine.parse("Dentist tomorrow 2pm", nowLocal: "2026-12-14T09:00:00", tz: "UTC")
        let item = try XCTUnwrap(parsed.newItem(in: .gmt, idPrefix: "share", link: URL(string: "https://example.com/a")))
        XCTAssertEqual(item.notes, "https://example.com/a")
        XCTAssertTrue(item.id.hasPrefix("share-"))
        var repeating = task("r")
        repeating.rrule = "FREQ=WEEKLY"
        XCTAssertTrue(task("t").canTick)
        XCTAssertFalse(repeating.canTick)
        XCTAssertFalse(CalendarItem(id: "e", kind: .event, title: "x").canTick)
        XCTAssertFalse(CalendarItem(id: "holidays:x", kind: .task, title: "x").canTick)
    }
}
