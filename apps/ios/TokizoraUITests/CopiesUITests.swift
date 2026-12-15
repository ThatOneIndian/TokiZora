import XCTest

final class CopiesUITests: XCTestCase {
    func testShowEveryCopyIsOffOnTheCalendarsPageAndCanBeTurnedOn() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        app.tabBars.buttons["Settings"].tap()
        let link = app.buttons["calendars"]
        for _ in 0..<6 where !link.isHittable { app.swipeUp() }
        link.tap()
        let toggle = app.switches["show-every-copy"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(toggle.value as? String, "1")
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = "calendars-copies"
        picture.lifetime = .keepAlways
        add(picture)
    }
}
