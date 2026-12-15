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
