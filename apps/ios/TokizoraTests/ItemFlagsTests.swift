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
