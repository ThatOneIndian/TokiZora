import XCTest

final class TripUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + extra
        app.launch()
        return app
    }

    private func quickAdd(_ app: XCUIApplication, _ text: String) {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText(text)
        app.buttons["quick-add-save"].tap()
    }

    func testAnItemCanBeAddedToATripAndTheFormOffersStayAndJourney() {
        let app = launch()
        // Starts today, so its banner is on the first screen (the 1st of a month is the safe day to run it twice).
        let today = Calendar.current.dateComponents([.day], from: .now).day!
        let month = Date.now.formatted(.dateTime.month(.abbreviated).locale(Locale(identifier: "en_US")))
        quickAdd(app, "trip: Kyoto \(month) \(today)-\(today < 28 ? today + 2 : today)")
        quickAdd(app, "Dinner tomorrow 7pm")
        XCTAssertTrue(app.buttons["all-day-banner"].firstMatch.waitForExistence(timeout: 5))
        let banner = app.buttons.matching(identifier: "all-day-banner").allElementsBoundByIndex.first { $0.frame.minX >= 0 && $0.frame.minX < app.frame.width }
        banner?.tap()
        XCTAssertTrue(app.descendants(matching: .any)["trip-add-to"].firstMatch.waitForExistence(timeout: 8), app.debugDescription)
        shot("trip-plan")
        app.descendants(matching: .any)["trip-add-to"].firstMatch.tap()
        let candidate = app.buttons["trip-candidate"].firstMatch
        XCTAssertTrue(candidate.waitForExistence(timeout: 5))
        shot("trip-add")
        candidate.tap()
        XCTAssertTrue(app.buttons["trip-candidate"].firstMatch.waitForNonExistence(timeout: 5))
        app.buttons["trip-add-done"].tap()
        XCTAssertTrue(app.buttons["trip-entry"].firstMatch.waitForExistence(timeout: 5))
        app.buttons["trip-entry"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-trip"].firstMatch.waitForExistence(timeout: 5))
        let role = app.descendants(matching: .any)["editor-trip-role"].firstMatch
        XCTAssertTrue(role.exists)
        role.tap()
        app.buttons["Journey"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-zone-from"].firstMatch.exists)
        shot("trip-journey-form")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
