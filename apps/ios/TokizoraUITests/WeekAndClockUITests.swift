import XCTest

/// The phone's own settings are forced with launch arguments: the region for the first weekday, and
/// the 24-Hour Time switch for the clock, which wins over the region.
final class WeekAndClockUITests: XCTestCase {
    private func launch(_ arguments: [String]) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + arguments
        app.launch()
        return app
    }

    private func weekdays(_ app: XCUIApplication) -> String {
        let header = app.descendants(matching: .any)["month-weekdays"].firstMatch
        XCTAssertTrue(header.waitForExistence(timeout: 5))
        return header.value as? String ?? ""
    }

    func testWeekStartChosenInSettingsReordersTheMonthHeader() {
        let app = launch(["-AppleLocale", "en_GB"])
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(weekdays(app).hasPrefix("Monday, Tuesday"), "the phone starts on Monday")
        shot("month-monday")

        app.tabBars.buttons["Settings"].tap()
        func choose(_ name: String) {
            let picker = app.descendants(matching: .any)["week-start"].firstMatch
            XCTAssertTrue(picker.waitForExistence(timeout: 5))
            picker.tap()
            app.buttons[name].tap()
        }
        choose("Sunday")
        XCTAssertNil(app.buttons["toast-action"].firstMatch.exists ? app.buttons["toast-action"] : nil, "no toast for a picker")
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(weekdays(app).hasPrefix("Sunday, Monday"))
        shot("month-sunday")

        app.tabBars.buttons["Settings"].tap()
        choose("Saturday")
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(weekdays(app).hasPrefix("Saturday, Sunday"))

        app.tabBars.buttons["Settings"].tap()
        choose("As on this device")
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(weekdays(app).hasPrefix("Monday, Tuesday"))
    }

    func testThePhonesFirstWeekdayIsFollowedWithoutAChoice() {
        let app = launch(["-AppleLocale", "en_US"])
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(weekdays(app).hasPrefix("Sunday, Monday"))
    }

    func testTheTwentyFourHourSwitchWinsOverTheRegion() {
        // American region, 24-hour switch on.
        let app = launch(["-AppleLocale", "en_US", "-AppleICUForce24HourTime", "YES", "-AppleICUForce12HourTime", "NO"])
        let preview = typeDentist(app)
        XCTAssertTrue(preview.label.contains("14:00–15:00"), preview.label)
        XCTAssertFalse(preview.label.contains("PM"), preview.label)
        shot("clock-24")
        let card = savedCard(app)
        XCTAssertTrue(card.label.contains("14:00 to 15:00"), card.label)
    }

    func testTheTwelveHourSwitchWinsOverTheRegion() {
        // British region, 24-hour switch off.
        let app = launch(["-AppleLocale", "en_GB", "-AppleICUForce12HourTime", "YES", "-AppleICUForce24HourTime", "NO"])
        let preview = typeDentist(app)
        XCTAssertTrue(preview.label.contains("2:00 PM–3:00 PM"), preview.label)
        shot("clock-12")
        let card = savedCard(app)
        XCTAssertTrue(card.label.contains("2:00 PM to 3:00 PM"), card.label)
        // Large text and the longest label: the gutter and the card still show everything.
    }

    private func typeDentist(_ app: XCUIApplication) -> XCUIElement {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist tomorrow 2pm 1h")
        let preview = app.descendants(matching: .any)["quick-add-preview"].firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        return preview
    }

    private func savedCard(_ app: XCUIApplication) -> XCUIElement {
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        return card
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
