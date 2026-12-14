import XCTest

final class FindTimeUITests: XCTestCase {
    func testOpenTimesAreCopiedAsText() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        XCTAssertTrue(app.buttons["more"].waitForExistence(timeout: 10))
        app.buttons["more"].tap()
        app.buttons["Find a time"].tap()
        let copy = app.buttons["find-copy"]
        XCTAssertTrue(copy.waitForExistence(timeout: 5))
        XCTAssertEqual(copy.label, "Copy as text")
        XCTAssertTrue(app.buttons["find-share"].exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        (shot.name, shot.lifetime) = ("find-copy", .keepAlways)
        add(shot)
        copy.tap()
        XCTAssertTrue(app.buttons["Copied"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Copy as text"].waitForExistence(timeout: 5), "the note goes away by itself")
    }
}
