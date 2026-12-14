import XCTest

final class HolidayUITests: XCTestCase {
    func testSwitchingOnJapanShowsBothNamesAndOpensAReadOnlyPage() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()

        app.tabBars.buttons["Settings"].tap()
        let link = app.descendants(matching: .any)["calendars"].firstMatch
        var scrolls = 0
        while !link.exists || !link.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        link.tap()
        let japan = app.switches["holidays-jp"].firstMatch
        var swipes = 0
        while !japan.waitForExistence(timeout: 1), swipes < 4 { app.swipeUp(); swipes += 1 }
        XCTAssertTrue(japan.exists)
        japan.switches.firstMatch.tap()
        shot("holidays-calendars")
        app.navigationBars.buttons.firstMatch.tap()
        app.tabBars.buttons["Calendar"].tap()

        // The next Coming of Age Day is always ahead, whatever day this runs on.
        app.buttons["search"].tap()
        let field = app.textFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Coming of Age")
        app.buttons["search-hit"].firstMatch.tap()
        checkPage(app)
        shot("holiday-page")
        app.buttons["holiday-close"].tap()

        // Back on the day: the all-day card has the English name and, smaller, the Japanese one.
        let banner = app.buttons["holiday-banner"].firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 5))
        XCTAssertEqual(banner.label, "Coming of Age Day, 成人の日, all day")
        XCTAssertTrue(app.staticTexts["holiday-local-name"].exists)
        shot("holiday-day")
        banner.tap()
        checkPage(app)
    }

    private func checkPage(_ app: XCUIApplication) {
        XCTAssertTrue(app.descendants(matching: .any)["holiday-sheet"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coming of Age Day"].exists)
        XCTAssertTrue(app.staticTexts["成人の日"].exists)
        XCTAssertTrue(app.staticTexts["Holidays · Japan"].exists)
        XCTAssertEqual(app.textFields.count + app.textViews.count + app.switches.count, 0)
        for name in ["Save", "Delete", "Edit", "Done", "Duplicate"] { XCTAssertFalse(app.buttons[name].exists, name) }
        XCTAssertFalse(app.descendants(matching: .any)["editor-title"].exists)
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
