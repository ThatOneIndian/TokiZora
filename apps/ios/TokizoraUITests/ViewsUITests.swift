import XCTest

/// The Calendar tab's switch: Day, Week, Month, Agenda.
final class ViewsUITests: XCTestCase {
    private func launch(_ arguments: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        XCTAssertTrue(app.buttons["view-week"].waitForExistence(timeout: 10))
        return app
    }

    private func add(_ app: XCUIApplication, _ text: String) {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText(text)
        app.buttons["quick-add-save"].tap()
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
    }

    private func headings(_ app: XCUIApplication) -> Int {
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'week-day-'")).count
    }

    func testTheSwitchHasFourViewsAndDayIsFirst() {
        let app = launch()
        XCTAssertEqual(["Calendar", "To do", "Settings"].filter { app.tabBars.buttons[$0].exists }.count, 3)
        XCTAssertFalse(app.tabBars.buttons["Month"].exists)
        XCTAssertTrue(app.buttons["view-day"].isSelected)
        for view in ["week", "month", "agenda", "day"] {
            app.buttons["view-\(view)"].tap()
            XCTAssertTrue(app.buttons["view-\(view)"].isSelected, view)
            XCTAssertGreaterThanOrEqual(app.buttons["view-\(view)"].frame.height, 44)
        }
        XCTAssertTrue(app.buttons["search"].exists && app.buttons["more"].exists)
    }

    func testTheWeekShowsThreeDaysAndAnEventCanBeMovedWithinItsDay() {
        let app = launch()
        add(app, "Workshop tomorrow 10am 1h")
        app.buttons["view-week"].tap()
        XCTAssertEqual(headings(app), 3)
        let card = app.buttons["event-card"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        shot("week-yozora")

        Thread.sleep(forTimeInterval: 1)
        let before = card.frame
        let hold = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        hold.press(forDuration: 0.8, thenDragTo: hold.withOffset(CGVector(dx: 0, dy: 130)))
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
        XCTAssertEqual(card.frame.minY - before.minY, 128, accuracy: 12, "before \(before) after \(card.frame)")
        XCTAssertEqual(card.frame.minX, before.minX, accuracy: 1, "stays in its day")

        // A swipe pages by the three days shown.
        let firstDay = { app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'week-day-'")).firstMatch.identifier }
        let first = firstDay()
        app.swipeLeft()
        let paged = firstDay()
        XCTAssertNotEqual(paged, first)
        app.swipeRight()
        XCTAssertEqual(firstDay(), first)
        app.buttons["Today"].tap()
        XCTAssertNotEqual(firstDay(), first, "today is not where the event was added")
    }

    func testTheWeekInAsazora() {
        let app = launch(["-uiTestingLight"])
        add(app, "Workshop tomorrow 10am 1h")
        add(app, "Offsite tomorrow all day")
        app.buttons["view-week"].tap()
        XCTAssertTrue(app.buttons["event-card"].firstMatch.waitForExistence(timeout: 5))
        shot("week-asazora")
    }

    func testTurnedTheWeekShowsSevenDaysAndLeavingItGoesUpright() {
        let app = launch()
        add(app, "Workshop tomorrow 10am 1h")
        app.buttons["view-week"].tap()
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(app.buttons["week-day-\(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'week-day-'")).firstMatch.identifier.dropFirst(9))"].waitForExistence(timeout: 5))
        let seven = NSPredicate(format: "count == 7")
        expectation(for: seven, evaluatedWith: app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'week-day-'")))
        waitForExpectations(timeout: 8)
        shot("week-landscape")
        app.buttons["view-month"].tap()
        let upright = NSPredicate { _, _ in app.windows.firstMatch.frame.height > app.windows.firstMatch.frame.width }
        expectation(for: upright, evaluatedWith: nil)
        waitForExpectations(timeout: 8)
    }

    func testLargeTextShowsOneDayInTheWeekAndKeepsTheSwitchWhole() {
        let app = launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        add(app, "Workshop tomorrow 10am 1h")
        app.buttons["view-week"].tap()
        XCTAssertEqual(headings(app), 1)
        XCTAssertTrue(app.buttons["event-card"].firstMatch.waitForExistence(timeout: 5))
        shot("week-accessibility5")
        app.buttons["view-agenda"].tap()
        XCTAssertTrue(app.buttons["agenda-row"].firstMatch.waitForExistence(timeout: 5))
        shot("agenda-accessibility5")
    }

    func testTheAgendaFoldsEmptyDaysOpensRowsAndHeadingsAndLoadsEarlierDays() {
        let app = launch()
        add(app, "Dentist tomorrow 2pm 1h")
        app.buttons["view-agenda"].tap()
        let today = app.buttons.matching(NSPredicate(format: "identifier == 'agenda-heading' AND label CONTAINS 'today'")).firstMatch
        XCTAssertTrue(today.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Nothing planned'")).firstMatch.exists)
        let row = app.buttons["agenda-row"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.hasPrefix("Dentist"), row.label)
        // Days after it have nothing: one line, with the dates.
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Nothing planned ·'")).firstMatch.waitForExistence(timeout: 5))
        shot("agenda-yozora")

        // Pulling down brings earlier days in above: today is pushed down, never up out of sight.
        let y = today.frame.minY
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)))
        Thread.sleep(forTimeInterval: 2)
        XCTAssertGreaterThanOrEqual(today.frame.minY, y - 4)
        app.swipeDown()
        XCTAssertTrue(app.buttons["Today"].waitForExistence(timeout: 5))
        shot("agenda-earlier")
        app.buttons["Today"].tap()
        XCTAssertTrue(today.waitForExistence(timeout: 5))
        XCTAssertTrue(today.isHittable)

        row.tap()
        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        app.buttons.matching(identifier: "agenda-heading").element(boundBy: 1).tap()
        XCTAssertTrue(app.buttons["view-day"].isSelected)
    }

    func testTheAgendaInAsazora() {
        let app = launch(["-uiTestingLight"])
        add(app, "Dentist tomorrow 2pm 1h")
        app.buttons["view-agenda"].tap()
        XCTAssertTrue(app.buttons["agenda-row"].firstMatch.waitForExistence(timeout: 5))
        shot("agenda-asazora")
    }

    func testASearchResultGoesToDay() {
        let app = launch()
        add(app, "Workshop tomorrow 10am 1h")
        app.buttons["view-agenda"].tap()
        app.buttons["search"].tap()
        let field = app.textFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Workshop")
        app.buttons["search-hit"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-title"].firstMatch.waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["view-day"].isSelected)
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
