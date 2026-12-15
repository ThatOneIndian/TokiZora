import XCTest

final class TodoBucketsUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("task Pay rent")
        app.buttons["quick-add-save"].tap()
        app.tabBars.buttons["To do"].tap()
        XCTAssertTrue(app.buttons["todo-fold-Someday"].waitForExistence(timeout: 5))
        let row = app.buttons["Pay rent"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.press(forDuration: 1)
        app.buttons["Move to This week"].firstMatch.tap()
        XCTAssertTrue(app.buttons["todo-fold-This week"].waitForExistence(timeout: 5))
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = extra.isEmpty ? "todo-buckets-night" : "todo-buckets-daylight"
        picture.lifetime = .keepAlways
        add(picture)
    }

    func testMovingATaskToThisWeekInNight() { run([]) }
    func testMovingATaskToThisWeekInDaylight() { run(["-uiTestingLight"]) }
}
