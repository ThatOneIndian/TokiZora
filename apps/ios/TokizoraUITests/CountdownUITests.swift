import XCTest

final class CountdownUITests: XCTestCase {
    private func launch(_ arguments: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        return app
    }

    /// A trip a few days ahead, written the way Quick Add reads it: "trip: Kyoto Dec 25-27".
    private func addTrip(_ app: XCUIApplication) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        // Within one month, so that the text is plain.
        let offset = (10...40).first { calendar.component(.day, from: calendar.date(byAdding: .day, value: $0, to: .now)!) <= 26 }!
        let start = calendar.date(byAdding: .day, value: offset, to: .now)!
        let month = start.formatted(.dateTime.month(.abbreviated).locale(Locale(identifier: "en_US")))
        let day = calendar.component(.day, from: start)
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        // On a slow simulator the field can show before it has the keyboard.
        field.tap()
        field.typeText("trip: Kyoto \(month) \(day)-\(day + 2)")
        app.buttons["quick-add-save"].tap()
        return offset
    }

    private func check(_ app: XCUIApplication, _ suffix: String) {
        let offset = addTrip(app)
        app.buttons["search"].tap()
        let field = app.textFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Kyoto")
        app.buttons["search-hit"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-title"].firstMatch.waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        let banner = app.buttons["all-day-banner"].firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 5))
        XCTAssertTrue(banner.label.contains("in \(offset) days"), banner.label)
        shot("countdown-banner-\(suffix)")
        banner.tap()
        let dates = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", " · in \(offset) days")).firstMatch
        XCTAssertTrue(dates.waitForExistence(timeout: 5))
        shot("countdown-trip-\(suffix)")
    }

    func testATripSaysInHowManyDaysOnTheDayAndInItsSheetInYozora() { check(launch(), "yozora") }
    func testATripSaysInHowManyDaysOnTheDayAndInItsSheetInAsazora() { check(launch(["-uiTestingLight"]), "asazora") }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
