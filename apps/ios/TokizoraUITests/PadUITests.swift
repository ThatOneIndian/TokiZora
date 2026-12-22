import XCTest

/// The iPad's layouts. They need an iPad simulator and are skipped on an iPhone; the Mobile workflow has a job for them.
final class PadUITests: XCTestCase {
    private func launch(_ orientation: UIDeviceOrientation, _ arguments: [String] = []) throws -> XCUIApplication {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "needs an iPad")
        continueAfterFailure = false
        XCUIDevice.shared.orientation = orientation
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        XCTAssertTrue(app.buttons["view-week"].waitForExistence(timeout: 20))
        return app
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
    }

    private func add(_ app: XCUIApplication, _ text: String) {
        app.buttons["quick-add"].firstMatch.tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText(text)
        app.buttons["quick-add-save"].tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
    }

    private func fill(_ app: XCUIApplication) {
        for text in ["Team standup today 9am 30m", "Product review today 10am 1h", "Lunch with Maya today 12:30pm 1h", "Design sync tomorrow 11am 1h", "Offsite tomorrow all day"] { add(app, text) }
    }

    private func buttons(_ app: XCUIApplication, _ prefix: String) -> XCUIElementQuery {
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix))
    }

    private func panel(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["side-panel"].firstMatch }

    func testOnItsSideWeekHasSevenDaysArrowsAndAPanelThatCanBeHidden() throws {
        let app = try launch(.landscapeLeft)
        fill(app)
        shot("ipad-day")
        app.buttons["view-week"].tap()
        XCTAssertTrue(panel(app).waitForExistence(timeout: 5))
        XCTAssertEqual(buttons(app, "week-day-").count, 7)
        shot("ipad-week")

        let first = buttons(app, "week-day-").firstMatch.identifier
        app.buttons["Next week"].tap()
        XCTAssertNotEqual(buttons(app, "week-day-").firstMatch.identifier, first)
        app.buttons["Previous week"].tap()
        XCTAssertEqual(buttons(app, "week-day-").firstMatch.identifier, first)

        // The small month chooses a day; the panel shows it.
        let day = buttons(app, "small-month-").element(boundBy: 9)
        day.tap()
        XCTAssertTrue(day.isSelected)

        app.buttons["panel-toggle"].tap()
        XCTAssertTrue(panel(app).waitForNonExistence(timeout: 5))
        shot("ipad-week-no-panel")
        app.buttons["panel-toggle"].tap()
        XCTAssertTrue(panel(app).waitForExistence(timeout: 5))
    }

    func testAnEventCanBeDraggedToAnotherDay() throws {
        let app = try launch(.landscapeLeft)
        // Not today: a week with today opens at the current time, which can leave 10:00 out of view.
        add(app, "Product review in 7 days 10am 1h")
        app.buttons["view-week"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Product review'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        XCTAssertTrue(card.isHittable)
        let headings = buttons(app, "week-day-")
        let before = card.frame, column = headings.element(boundBy: 1).frame.minX - headings.element(boundBy: 0).frame.minX
        let first = headings.firstMatch.identifier
        // Two days on, or back when the week ends before that.
        let days: CGFloat = before.midX + 2 * column < headings.element(boundBy: 6).frame.maxX ? 2.0 : -2.0
        let start = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25))
        start.press(forDuration: 0.8, thenDragTo: start.withOffset(CGVector(dx: days * column, dy: 0)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
        XCTAssertEqual(card.frame.minX, before.minX + days * column, accuracy: 6)
        XCTAssertEqual(card.frame.minY, before.minY, accuracy: 6)
        XCTAssertEqual(headings.firstMatch.identifier, first, "a drag does not turn the week")
        shot("ipad-week-dragged")
    }

    func testOnItsSideMonthOpensAnEventFromItsTitleAndADayInThePanel() throws {
        let app = try launch(.landscapeLeft)
        fill(app)
        app.buttons["view-month"].tap()
        let item = app.buttons.matching(identifier: "month-item").matching(NSPredicate(format: "label BEGINSWITH 'Offsite'")).firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 5))
        shot("ipad-month")
        item.tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-title"].firstMatch.waitForExistence(timeout: 5))
        shot("ipad-form")
        app.buttons["Cancel"].firstMatch.tap()

        let heading = app.staticTexts["panel-day"]
        XCTAssertTrue(heading.waitForExistence(timeout: 5))
        let before = heading.label
        // Two days of the first full week, so one of them is not chosen yet.
        let days = buttons(app, "month-day-")
        let day = days.element(boundBy: 8).frame.minX == 0 ? days.element(boundBy: 9) : days.element(boundBy: 8)
        // Under the titles, near the lower edge of the cell.
        day.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.92)).tap()
        XCTAssertTrue(app.buttons["view-month"].isSelected)
        XCTAssertNotEqual(heading.label, before)
        day.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.92)).tap()
        XCTAssertTrue(app.buttons["view-day"].isSelected)

        for view in ["agenda", "year"] {
            app.buttons["view-\(view)"].tap()
            XCTAssertTrue(app.buttons["view-\(view)"].isSelected)
            XCTAssertFalse(app.buttons["panel-toggle"].exists)
            shot("ipad-\(view)")
        }
    }

    func testUprightInAsazoraThereIsNoPanel() throws {
        let app = try launch(.portrait, ["-uiTestingLight"])
        fill(app)
        app.buttons["view-week"].tap()
        XCTAssertEqual(buttons(app, "week-day-").count, 7)
        shot("ipad-upright-week")
        app.buttons["view-month"].tap()
        XCTAssertTrue(app.buttons["month-item"].firstMatch.waitForExistence(timeout: 5))
        shot("ipad-upright-month")
        XCTAssertFalse(app.buttons["panel-toggle"].exists)
        for tab in ["To do", "Settings"] {
            app.buttons[tab].firstMatch.tap()
            shot("ipad-upright-\(tab == "To do" ? "todo" : "settings")")
        }
    }

    private func shot(_ name: String) {
        Thread.sleep(forTimeInterval: 0.6)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
