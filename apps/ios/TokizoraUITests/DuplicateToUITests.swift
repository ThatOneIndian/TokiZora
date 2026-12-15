import XCTest

final class DuplicateToUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Gym tomorrow 7am 1h")
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Gym'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        var scrolls = 0
        while !card.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        card.tap()
        let button = app.buttons["editor-duplicate-to"].firstMatch
        scrolls = 0
        while !button.exists || !button.isHittable, scrolls < 12 { app.swipeUp(); scrolls += 1 }
        button.tap()
        XCTAssertTrue(app.datePickers["duplicate-date"].firstMatch.waitForExistence(timeout: 5) || app.buttons["duplicate-confirm"].waitForExistence(timeout: 5))
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = extra.isEmpty ? "duplicate-to-night" : "duplicate-to-daylight"
        picture.lifetime = .keepAlways
        add(picture)
        app.buttons["duplicate-confirm"].tap()
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
    }

    func testDuplicateToInNight() { run([]) }
    func testDuplicateToInDaylight() { run(["-uiTestingLight"]) }
}
