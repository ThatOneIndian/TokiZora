import XCTest

final class SmokeTests: XCTestCase {
    func testQuickAddEditUndoAndDelete() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()

        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist 2pm 1h +25m drive")
        app.buttons["quick-add-save"].tap()

        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        if !card.waitForExistence(timeout: 5) {
            // After 14:00 the parser may pick tomorrow.
            app.swipeLeft()
        }
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        if !card.isHittable { app.swipeUp() }
        card.tap()

        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText(" check")
        app.buttons["editor-save"].tap()
        let edited = app.buttons.matching(NSPredicate(format: "label CONTAINS 'check'")).firstMatch
        XCTAssertTrue(edited.waitForExistence(timeout: 5))

        app.buttons["toast-action"].tap()
        XCTAssertTrue(edited.waitForNonExistence(timeout: 5))
        XCTAssertTrue(card.exists)
    }
}
