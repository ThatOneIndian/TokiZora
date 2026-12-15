import XCTest

final class SetupUITests: XCTestCase {
    private func launch(_ extra: [String] = [], wipe: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        // A British phone: Monday first, so a changed week start is visible.
        app.launchArguments = ["-uiTesting", "-uiTestingSetup", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + (wipe ? ["-uiTestingWipe"] : []) + extra
        app.launch()
        return app
    }

    private func sheet(_ app: XCUIApplication) -> XCUIElement { app.staticTexts["setup-title"].firstMatch }

    private func weekdays(_ app: XCUIApplication) -> String {
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        let header = app.descendants(matching: .any)["month-weekdays"].firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 5))
        return header.value as? String ?? ""
    }

    func testDoneAppliesTheChoicesAndTheSheetNeverReturns() {
        let app = launch(wipe: true)
        XCTAssertTrue(sheet(app).waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Make it yours"].exists)
        XCTAssertTrue(app.staticTexts["You can change all of this later in Settings."].exists)
        shot("setup-yozora")

        app.buttons["setup-theme"].tap()
        app.buttons["Asazora"].tap()
        let week = app.descendants(matching: .any)["setup-week-start"].firstMatch
        week.tap()
        app.buttons["Sunday"].tap()
        app.switches["setup-holidays-jp"].firstMatch.tap()
        shot("setup-chosen")
        app.buttons["setup-done"].tap()
        XCTAssertTrue(sheet(app).waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.buttons["toast-action"].exists, "no undo is offered")

        XCTAssertTrue(weekdays(app).hasPrefix("Sunday, Monday"))
        app.tabBars.buttons["Settings"].tap()
        XCTAssertTrue(app.buttons["theme"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["theme"].label.contains("Asazora") || (app.buttons["theme"].value as? String ?? "").contains("Asazora"))
        shot("setup-applied-asazora")

        // The same storage again: the sheet is gone for good, and the choices are still there.
        app.terminate()
        let second = launch()
        XCTAssertTrue(second.tabBars.buttons["Calendar"].waitForExistence(timeout: 10))
        XCTAssertFalse(sheet(second).waitForExistence(timeout: 3))
        XCTAssertTrue(weekdays(second).hasPrefix("Sunday, Monday"))
    }

    func testSkipAppliesNothingAndTheSheetNeverReturns() {
        let app = launch(wipe: true)
        XCTAssertTrue(sheet(app).waitForExistence(timeout: 10))
        app.buttons["setup-theme"].tap()
        app.buttons["Asazora"].tap()
        app.switches["setup-holidays-jp"].firstMatch.tap()
        app.buttons["setup-skip"].tap()
        XCTAssertTrue(sheet(app).waitForNonExistence(timeout: 5))
        XCTAssertTrue(weekdays(app).hasPrefix("Monday, Tuesday"))
        app.tabBars.buttons["Settings"].tap()
        XCTAssertTrue(app.buttons["theme"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["theme"].label.contains("Yozora") || (app.buttons["theme"].value as? String ?? "").contains("Yozora"))
        app.terminate()
        let second = launch()
        XCTAssertTrue(second.tabBars.buttons["Calendar"].waitForExistence(timeout: 10))
        XCTAssertFalse(sheet(second).waitForExistence(timeout: 3))
    }

    func testSwipingItAwayIsSkip() {
        let app = launch(wipe: true)
        XCTAssertTrue(sheet(app).waitForExistence(timeout: 10))
        app.buttons["setup-theme"].tap()
        app.buttons["Asazora"].tap()
        // A drag that starts on the title, as a thumb would, and runs to the bottom of the screen.
        app.staticTexts["setup-title"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)), withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(sheet(app).waitForNonExistence(timeout: 5))
        app.tabBars.buttons["Settings"].tap()
        XCTAssertTrue(app.buttons["theme"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["theme"].label.contains("Yozora") || (app.buttons["theme"].value as? String ?? "").contains("Yozora"))
        app.terminate()
        XCTAssertFalse(sheet(launch()).waitForExistence(timeout: 3))
    }

    func testDaylightAndLargeTextKeepEveryRowAndBothButtonsReachable() {
        let app = launch(["-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"], wipe: true)
        XCTAssertTrue(sheet(app).waitForExistence(timeout: 10))
        shot("setup-asazora-large-text")
        XCTAssertGreaterThanOrEqual(sheet(app).frame.minX, 0, "nothing widens the sheet past the screen")
        XCTAssertLessThanOrEqual(app.buttons["setup-done"].frame.width, app.frame.width - 30)
        let alerts = app.switches["setup-alerts"].firstMatch
        var swipes = 0
        while !(alerts.exists && alerts.isHittable), swipes < 8 { app.swipeUp(); swipes += 1 }
        XCTAssertTrue(alerts.isHittable, "the last row scrolls into view")
        XCTAssertTrue(app.buttons["setup-done"].isHittable)
        XCTAssertTrue(app.buttons["setup-skip"].isHittable)
        shot("setup-asazora-large-text-bottom")
        app.buttons["setup-skip"].tap()
        XCTAssertTrue(sheet(app).waitForNonExistence(timeout: 5))
    }

    func testTheNormalTestingModeStartsPastIt() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        XCTAssertTrue(app.buttons["quick-add"].waitForExistence(timeout: 10))
        XCTAssertFalse(sheet(app).exists)
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
