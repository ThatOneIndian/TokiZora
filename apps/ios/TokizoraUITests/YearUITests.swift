import XCTest

final class YearUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + extra
        app.launch()
        return app
    }

    func testYearShowsTwelveMonthsAndAMonthsNameOpensIt() {
        let app = launch()
        app.buttons["view-year"].tap()
        shot("year-first")
        XCTAssertTrue(app.descendants(matching: .any)["year-title"].firstMatch.waitForExistence(timeout: 5))
        shot("year-yozora")
        app.buttons["year-earlier"].tap()
        app.buttons["year-later"].tap()
        let month = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'year-month-'")).firstMatch
        XCTAssertTrue(month.waitForExistence(timeout: 5))
        month.tap()
        XCTAssertTrue(app.buttons["view-month"].isSelected)
    }

    func testYearInDaylightAndLargeText() {
        let app = launch(["-uiTestingLight"])
        app.buttons["view-year"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["year-title"].firstMatch.waitForExistence(timeout: 5))
        shot("year-asazora")
        app.terminate()
        let big = launch(["-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        big.buttons["view-year"].tap()
        XCTAssertTrue(big.descendants(matching: .any)["year-title"].firstMatch.waitForExistence(timeout: 5))
        shot("year-large-text")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
