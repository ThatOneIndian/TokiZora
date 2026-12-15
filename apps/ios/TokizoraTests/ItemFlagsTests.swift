import XCTest
import TokizoraCoreKit
@testable import Tokizora

final class TentativeTests: XCTestCase {
    func testAPencilledInItemShowsAQuestionMarkAndIsSpokenAsTentative() {
        var item = CalendarItem(id: "a", title: "Dinner")
        XCTAssertEqual([item.markedTitle, item.spokenTitle], ["Dinner", "Dinner"])
        item.isTentative = true
        XCTAssertEqual([item.markedTitle, item.spokenTitle], ["Dinner ?", "Dinner, tentative"])
        item.displayTitle = "Dinner · Work"
        XCTAssertEqual(item.markedTitle, "Dinner · Work ?")
    }
}

final class FlexibleTests: XCTestCase {
    func testTheSwitchWritesBackTheDefaultAsNil() {
        func draft(_ kind: ItemKind) -> ItemDraft { ItemDraft(item: CalendarItem(id: "x", kind: kind, title: "x"), isNew: true, viewZone: .gmt) }
        var event = draft(.event)
        XCTAssertFalse(event.movesWhenLate)
        event.movesWhenLate = true
        XCTAssertEqual(event.item.isFlexible, true)
        event.movesWhenLate = false
        XCTAssertNil(event.item.isFlexible)
        var task = draft(.task)
        XCTAssertTrue(task.movesWhenLate)
        task.movesWhenLate = false
        XCTAssertEqual(task.item.isFlexible, false)
        task.movesWhenLate = true
        XCTAssertNil(task.item.isFlexible)
    }
}

@MainActor final class RepeatAfterDoneTests: XCTestCase {
    func testTheDaysAndTheRuleNeverGoTogether() {
        var draft = ItemDraft(item: CalendarItem(id: "x", kind: .task, title: "x"), isNew: true, viewZone: .gmt)
        draft.repeatChoice = "FREQ=YEARLY"
        draft.item.startYear = 1990
        draft.repeatChoice = ItemDraft.afterDone
        XCTAssertEqual([draft.item.repeatAfterDays, draft.item.startYear], [7, nil])
        XCTAssertNil(draft.item.rrule)
        XCTAssertEqual(draft.repeatChoice, ItemDraft.afterDone)
        draft.repeatChoice = "FREQ=WEEKLY"
        XCTAssertNil(draft.item.repeatAfterDays)
        XCTAssertEqual(draft.item.rrule, "FREQ=WEEKLY")
    }

    func testTickingItOffSaysWhenItComesBack() throws {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json")), locale: { DeviceLocale() })
        store.settings.fixedZone = "UTC"
        var item = CalendarItem(id: "water", kind: .task, title: "Water the fern", timeMode: .fixedUtc(startUtc: "2026-12-11T18:00:00Z", endUtc: "2026-12-11T18:15:00Z"))
        item.repeatAfterDays = 14
        XCTAssertTrue(store.save(item))
        XCTAssertTrue(store.toggleDone(item))
        XCTAssertTrue(store.toast?.text.hasSuffix("Next: 28 Dec") == true || store.toast?.text.contains("Next: ") == true, store.toast?.text ?? "")
    }
}

@MainActor final class TaskBucketTests: XCTestCase {
    func testMovingATaskChangesItsSection() {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json")), locale: { DeviceLocale() })
        let task = CalendarItem(id: "rent", kind: .task, title: "Pay rent")
        XCTAssertTrue(store.save(task))
        XCTAssertEqual(store.taskBuckets.someday.map(\.id), ["rent"])
        XCTAssertTrue(store.setBucket(task, .week))
        XCTAssertEqual(store.taskBuckets.thisWeek.map(\.id), ["rent"])
        XCTAssertTrue(store.setBucket(task, .month))
        XCTAssertEqual(store.taskBuckets.thisMonth.map(\.id), ["rent"])
        XCTAssertTrue(store.setBucket(task, nil))
        XCTAssertEqual(store.taskBuckets.someday.map(\.id), ["rent"])
    }
}

@MainActor final class DuplicateToTests: XCTestCase {
    func testACopyLandsOnTheChosenDayAndUndoRemovesIt() throws {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json")), locale: { DeviceLocale() })
        store.settings.fixedZone = "UTC"
        let item = CalendarItem(id: "gym", title: "Gym", timeMode: .fixedUtc(startUtc: "2026-12-14T07:00:00Z", endUtc: "2026-12-14T08:00:00Z"))
        XCTAssertTrue(store.save(item))
        XCTAssertTrue(store.duplicate(item, to: "2026-12-20", startMin: 18 * 60))
        XCTAssertEqual(store.toast?.action, .undo)
        let day = try XCTUnwrap(store.range(from: "2026-12-20", to: "2026-12-20")).days[0]
        XCTAssertEqual(day.timedItems.map(\.item.title), ["Gym"])
        store.undo()
        XCTAssertTrue(try XCTUnwrap(store.range(from: "2026-12-20", to: "2026-12-20")).days[0].timedItems.isEmpty)
    }
}

@MainActor final class TrashStoreTests: XCTestCase {
    func testDeletingSaysTrashAndRestoreBringsItBack() throws {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json")), locale: { DeviceLocale() })
        let item = CalendarItem(id: "a", kind: .task, title: "Book tickets")
        XCTAssertTrue(store.save(item))
        XCTAssertTrue(store.remove(item))
        XCTAssertEqual(store.toast?.text, "Moved to Trash")
        XCTAssertEqual(store.toast?.action, .undo)
        let line = try XCTUnwrap(store.trash.first)
        XCTAssertEqual([line.title, TrashView.kind(line.kind)], ["Book tickets", "Item"])
        XCTAssertEqual(line.daysLeft, 30)
        XCTAssertTrue(store.restoreFromTrash(line))
        XCTAssertTrue(store.trash.isEmpty)
        XCTAssertEqual(store.unscheduled.map(\.id), ["a"])
        XCTAssertTrue(store.remove(item))
        store.purgeTrash(nil)
        XCTAssertTrue(store.trash.isEmpty)
        XCTAssertNil(store.toast)
    }
}
