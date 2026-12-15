import XCTest

final class InsightsUITests: XCTestCase {
    func testInsightsIsOffUntilSwitchedOnThenReachedFromSettingsAndTheMenu() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Piano 3pm for 2h")
        app.buttons["quick-add-save"].tap()
        app.tabBars.buttons["Settings"].tap()
        let toggle = app.switches["insights-toggle"]
        for _ in 0..<6 where !toggle.isHittable { app.swipeUp() }
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let open = app.buttons["insights-open"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        open.tap()
        XCTAssertTrue(app.staticTexts["insights-total"].waitForExistence(timeout: 5))
        shot("insights-week")
        app.segmentedControls["insights-range"].buttons["Month"].tap()
        XCTAssertTrue(app.staticTexts["insights-total"].waitForExistence(timeout: 5))
        shot("insights-month")
        XCTAssertFalse(app.buttons["insights-later"].isEnabled, "no looking past the current range")
        app.buttons["insights-earlier"].tap()
        XCTAssertTrue(app.buttons["insights-later"].isEnabled)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["more"].tap()
        app.buttons["open-insights"].tap()
        XCTAssertTrue(app.staticTexts["insights-total"].waitForExistence(timeout: 5))
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
