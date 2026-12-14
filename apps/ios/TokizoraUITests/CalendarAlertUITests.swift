import XCTest

final class CalendarAlertUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        return app
    }

    func testACalendarsAlertShowsInTheFormsFirstChoice() {
        let app = launch()
        app.tabBars.buttons["Settings"].tap()
        scrollTo(app.descendants(matching: .any)["calendars"].firstMatch, in: app).tap()
        scrollTo(app.buttons["new-calendar"], in: app).tap()
        let name = app.textFields["calendar-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.typeText("Work")
        let alert = app.descendants(matching: .any)["calendar-alert"].firstMatch
        alert.tap()
        shot("calendar-alert-choices")
        app.buttons["30 min early"].tap()
        shot("calendar-alert-set")
        app.buttons["calendar-save"].tap()
        XCTAssertTrue(name.waitForNonExistence(timeout: 5))

        app.tabBars.buttons["Calendar"].tap()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist tomorrow 2pm 1h")
        app.buttons["quick-add-save"].tap()
        app.swipeLeft()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        card.tap()
        let picker = app.descendants(matching: .any)["editor-alert"].firstMatch
        while !picker.exists || !picker.isHittable { app.swipeUp() }
        XCTAssertTrue(picker.label.contains("As in Settings"), picker.label)
        let calendar = app.descendants(matching: .any)["editor-calendar"].firstMatch
        while !calendar.isHittable { app.swipeDown() }
        calendar.tap()
        app.buttons["Work"].tap()
        while !picker.isHittable { app.swipeUp() }
        XCTAssertTrue(picker.label.contains("As in Work: 30 min before"), picker.label)
        shot("editor-alert-from-calendar")
        let countdown = app.switches["editor-countdown"].firstMatch
        while !countdown.exists || !countdown.isHittable { app.swipeUp() }
        shot("editor-countdown")
    }

    func testTheCalendarFormReadsInDaylightAtTheLargestText() {
        let app = launch(["-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        app.tabBars.buttons["Settings"].tap()
        scrollTo(app.descendants(matching: .any)["calendars"].firstMatch, in: app).tap()
        scrollTo(app.buttons["new-calendar"], in: app).tap()
        let alert = app.descendants(matching: .any)["calendar-alert"].firstMatch
        XCTAssertTrue(scrollTo(alert, in: app).waitForExistence(timeout: 5))
        shot("calendar-alert-daylight-largest-text")
        XCTAssertTrue(app.buttons["calendar-save"].exists)
    }

    private func scrollTo(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
        var scrolls = 0
        while !element.exists || !element.isHittable, scrolls < 8 { app.swipeUp(); scrolls += 1 }
        return element
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
