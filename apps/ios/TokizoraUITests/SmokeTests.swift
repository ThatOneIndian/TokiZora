import XCTest

final class SmokeTests: XCTestCase {
    func testQuickAddEditUndoAndDelete() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()

        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist 2pm 1h +25m drive")
        app.buttons["quick-add-save"].tap()

        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        if !card.waitForExistence(timeout: 5) {
            // After 14:00 the parser may pick tomorrow.
            app.swipeLeft()
        }
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        // A card behind the floating tab bar counts as hittable, but the tap goes to the bar.
        let bar = app.tabBars.firstMatch
        for _ in 0..<6 where !(card.isHittable && card.frame.maxY < bar.frame.minY) { app.swipeUp(velocity: .slow) }
        card.tap()

        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText(" check")
        app.buttons["editor-save"].tap()
        let edited = app.buttons.matching(NSPredicate(format: "label CONTAINS 'check'")).firstMatch
        XCTAssertTrue(edited.waitForExistence(timeout: 5))

        app.buttons["toast-action"].tap()
        XCTAssertTrue(edited.waitForNonExistence(timeout: 5))
        XCTAssertTrue(card.exists)
    }

    func testHoldAndDragChoosesATime() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        XCTAssertTrue(app.buttons["quick-add"].waitForExistence(timeout: 10))
        // Tomorrow has no current-time line and opens at 08:00, whatever the hour the test runs.
        app.swipeLeft()

        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.60))
        start.press(forDuration: 0.8, thenDragTo: end)

        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText("Workshop")
        app.buttons["editor-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Workshop'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        // About 130 points at 64 to the hour: a tap would have given exactly one hour.
        XCTAssertGreaterThan(card.frame.height, 90)
    }

    func testHoldingAnEventMovesItAndItsLowerEdgeResizesIt() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        XCTAssertTrue(app.buttons["quick-add"].waitForExistence(timeout: 10))
        app.swipeLeft()
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)).tap()
        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText("Workshop")
        app.buttons["editor-save"].tap()
        let card = app.buttons["event-card"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        XCTAssertTrue(title.waitForNonExistence(timeout: 5))
        // The closing form also moves the page behind it.
        Thread.sleep(forTimeInterval: 1)

        let before = card.frame
        let hold = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        hold.press(forDuration: 0.8, thenDragTo: hold.withOffset(CGVector(dx: 0, dy: 130)))
        XCTAssertTrue(app.buttons["toast-action"].waitForExistence(timeout: 5))
        XCTAssertFalse(title.exists)
        XCTAssertEqual(card.frame.minY - before.minY, 128, accuracy: 9, "before \(before) after \(card.frame)")
        XCTAssertEqual(card.frame.height, before.height, accuracy: 1)

        let moved = card.frame
        let edge = card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9))
        edge.press(forDuration: 0.8, thenDragTo: edge.withOffset(CGVector(dx: 0, dy: 66)))
        XCTAssertEqual(card.frame.minY, moved.minY, accuracy: 1)
        XCTAssertEqual(card.frame.height - moved.height, 64, accuracy: 17)

        app.buttons["search"].tap()
        let field = app.textFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("work")
        app.buttons["search-hit"].firstMatch.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.value as? String, "Workshop")
    }

    func testAutomaticTravelAndTheMonth() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        let settings = app.tabBars.buttons["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        settings.tap()
        let travel = app.switches["travel-toggle"].firstMatch
        app.swipeUp() // Out from under the tab bar.
        XCTAssertTrue(travel.waitForExistence(timeout: 5))
        travel.switches.firstMatch.tap()
        let home = app.textFields["travel-home"]
        XCTAssertTrue(home.waitForExistence(timeout: 5))
        home.tap()
        home.typeText("12 Oak Street\n")
        shot("travel-settings")

        app.tabBars.buttons["Calendar"].tap()
        app.swipeLeft() // Tomorrow: whatever the hour, its events are still ahead.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).tap()
        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText("Lunch")
        let auto = app.switches["editor-travel"].firstMatch
        while !auto.exists || !auto.isHittable { app.swipeUp() }
        auto.switches.firstMatch.tap()
        shot("travel-editor")
        let place = app.textFields["Location"]
        while !place.exists || !place.isHittable { app.swipeUp() }
        place.tap()
        place.typeText("Cafe Luna")
        app.buttons["editor-save"].tap()
        let card = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Lunch' AND label CONTAINS 'minutes travel before'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        shot("travel-day")

        app.tabBars.buttons["Calendar"].tap()

        app.buttons["view-month"].tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Lunch'")).firstMatch.waitForExistence(timeout: 5))
        let month = app.staticTexts["month-title"]
        let current = month.label
        app.buttons["Next month"].tap()
        XCTAssertNotEqual(month.label, current)
        app.buttons["Today"].tap()
        XCTAssertEqual(month.label, current)
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
