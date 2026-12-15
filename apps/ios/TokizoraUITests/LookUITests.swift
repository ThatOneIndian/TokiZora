import XCTest

/// Screens where two features meet on one card or page, kept as pictures to look at.
final class LookUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + extra
        app.launch()
        return app
    }

    private func quickAdd(_ text: String, in app: XCUIApplication) {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText(text)
        app.buttons["quick-add-save"].tap()
    }

    private func card(_ title: String, in app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
    }

    private func dayWithTentativeAndRepeatingCards(_ extra: [String], _ suffix: String) {
        let app = launch(extra)
        app.tabBars.buttons["Settings"].tap()
        let sky = app.descendants(matching: .any)["sky-setting"].firstMatch
        for _ in 0..<6 where !sky.exists || !sky.isHittable { app.swipeUp() }
        sky.tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("Los Angeles")
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'sky-city-' AND label CONTAINS 'Los Angeles'")).firstMatch.tap()
        let bands = app.switches["sky-bands"].firstMatch
        XCTAssertTrue(bands.waitForExistence(timeout: 5))
        if !bands.isHittable { app.swipeUp() }
        bands.switches.firstMatch.tap()
        XCTAssertEqual(bands.value as? String, "1")
        let soften = app.switches["soften-repeating"]
        for _ in 0..<6 where !soften.isHittable { app.swipeUp() }
        soften.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(soften.value as? String, "1")
        app.tabBars.buttons["Calendar"].tap()

        quickAdd("Choir tomorrow 4pm 1h every day tentative", in: app)
        quickAdd("Piano tomorrow 5:30pm 1h every day", in: app)
        quickAdd("Dinner tomorrow 7pm 1h tentative", in: app)
        quickAdd("Walk tomorrow 8:30pm 1h", in: app)
        let choir = card("Choir", in: app)
        XCTAssertTrue(choir.waitForExistence(timeout: 5))
        XCTAssertTrue(choir.label.contains("tentative"), choir.label)
        // Drags the hour gutter until Choir sits high on the screen, with the sunset marks beside it.
        let window = app.windows.firstMatch
        if choir.frame.minY - window.frame.minY > 330 {
            let from = window.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.8))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 300 - choir.frame.minY + window.frame.minY)), withVelocity: .slow, thenHoldForDuration: 0.5)
        }
        shot("look-cards-\(suffix)")
    }

    func testTentativeAndRepeatingCardsWithSkyMarksInYozora() { dayWithTentativeAndRepeatingCards([], "yozora") }
    func testTentativeAndRepeatingCardsWithSkyMarksInAsazora() { dayWithTentativeAndRepeatingCards(["-uiTestingLight"], "asazora") }

    private func copiesShownOnce(_ extra: [String], _ suffix: String) {
        let app = launch(extra)
        app.tabBars.buttons["Settings"].tap()
        let link = app.descendants(matching: .any)["calendars"].firstMatch
        for _ in 0..<8 where !link.exists || !link.isHittable { app.swipeUp() }
        link.tap()
        let new = app.buttons["new-calendar"]
        for _ in 0..<8 where !new.exists || !new.isHittable { app.swipeUp() }
        new.tap()
        let name = app.textFields["calendar-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.typeText("Family")
        app.buttons["calendar-save"].tap()
        XCTAssertTrue(name.waitForNonExistence(timeout: 5))
        app.tabBars.buttons["Calendar"].tap()

        quickAdd("Lunch 1pm 1h", in: app)
        let lunch = card("Lunch", in: app)
        XCTAssertTrue(lunch.waitForExistence(timeout: 5))
        for _ in 0..<6 where !lunch.isHittable { app.swipeUp() }
        lunch.tap()
        let duplicate = app.buttons["editor-duplicate"].firstMatch
        for _ in 0..<12 where !duplicate.exists || !duplicate.isHittable { app.swipeUp() }
        duplicate.tap()
        let calendar = app.descendants(matching: .any)["editor-calendar"].firstMatch
        for _ in 0..<12 where !calendar.exists || !calendar.isHittable { app.swipeDown() }
        calendar.tap()
        app.buttons["Family"].tap()
        app.buttons["editor-save"].tap()
        XCTAssertTrue(lunch.waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Lunch'")).count, 1, "copies are shown once")
        for _ in 0..<6 where !lunch.isHittable { app.swipeUp() }
        shot("look-copies-day-\(suffix)")
        lunch.tap()
        XCTAssertTrue(app.staticTexts["Also in Family"].waitForExistence(timeout: 5))
        shot("look-copies-form-\(suffix)")
    }

    func testCopiesShownOnceInYozora() { copiesShownOnce([], "yozora") }
    func testCopiesShownOnceInAsazora() { copiesShownOnce(["-uiTestingLight"], "asazora") }

    private static let largest = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]

    private func insights(_ extra: [String], _ suffix: String) {
        let app = launch(extra)
        quickAdd("Piano 3pm for 2h", in: app)
        app.tabBars.buttons["Settings"].tap()
        let toggle = app.switches["insights-toggle"]
        for _ in 0..<10 where !toggle.isHittable { app.swipeUp() }
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let open = app.buttons["insights-open"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        for _ in 0..<4 where !open.isHittable { app.swipeUp() }
        open.tap()
        XCTAssertTrue(app.staticTexts["insights-total"].waitForExistence(timeout: 5))
        shot("look-insights-\(suffix)")
        app.swipeUp()
        shot("look-insights-\(suffix)-lower")
    }

    func testInsightsInAsazora() { insights(["-uiTestingLight"], "asazora") }
    func testInsightsAtTheLargestText() { insights(Self.largest, "largest") }

    func testToDoSectionsAtTheLargestText() {
        let app = launch(["-uiTestingLight"] + Self.largest)
        quickAdd("task Pay rent", in: app)
        app.tabBars.buttons["To do"].tap()
        XCTAssertTrue(app.buttons["todo-fold-Someday"].waitForExistence(timeout: 5))
        shot("look-todo-largest")
        app.swipeUp()
        shot("look-todo-largest-lower")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
