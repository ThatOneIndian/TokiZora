import XCTest

final class SoftenUITests: XCTestCase {
    func testSoftenRepeatingEventsIsOffAndCanBeTurnedOn() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Piano 3pm every day")
        app.buttons["quick-add-save"].tap()
        XCTAssertTrue(app.buttons["event-card"].firstMatch.waitForExistence(timeout: 5))
        app.tabBars.buttons["Settings"].tap()
        let toggle = app.switches["soften-repeating"]
        for _ in 0..<5 where !toggle.isHittable { app.swipeUp() }
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(toggle.value as? String, "1")
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(app.buttons["event-card"].firstMatch.waitForExistence(timeout: 5))
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = "soften-repeating"
        picture.lifetime = .keepAlways
        add(picture)
    }
}
