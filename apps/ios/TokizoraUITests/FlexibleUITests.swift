import XCTest

final class FlexibleUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dinner tomorrow 7pm 1h")
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dinner'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        var scrolls = 0
        while !card.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        card.tap()
        let toggle = app.switches["editor-flexible"].firstMatch
        scrolls = 0
        while !toggle.exists || !toggle.isHittable, scrolls < 10 { app.swipeUp(); scrolls += 1 }
        XCTAssertEqual(toggle.value as? String, "0", "an event stays put by default")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(toggle.value as? String, "1")
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = extra.isEmpty ? "flexible-night" : "flexible-daylight"
        picture.lifetime = .keepAlways
        add(picture)
    }

    func testFlexibleSwitchInNight() { run([]) }
    func testFlexibleSwitchInDaylight() { run(["-uiTestingLight"]) }
}
