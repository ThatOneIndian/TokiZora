import XCTest

final class TrashUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Gym tomorrow 7am 1h")
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Gym'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        var scrolls = 0
        while !card.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        card.tap()
        let delete = app.buttons["editor-delete"].firstMatch
        scrolls = 0
        while !delete.exists || !delete.isHittable, scrolls < 14 { app.swipeUp(); scrolls += 1 }
        delete.tap()
        XCTAssertTrue(app.staticTexts["Moved to Trash"].waitForExistence(timeout: 5))

        app.tabBars.buttons["Settings"].tap()
        scrolls = 0
        let link = app.descendants(matching: .any)["calendars"].firstMatch
        while !link.exists || !link.isHittable, scrolls < 8 { app.swipeUp(); scrolls += 1 }
        link.tap()
        let trash = app.buttons["trash"]
        scrolls = 0
        while !trash.exists || !trash.isHittable, scrolls < 8 { app.swipeUp(); scrolls += 1 }
        trash.tap()
        let restore = app.buttons["trash-restore"].firstMatch
        XCTAssertTrue(restore.waitForExistence(timeout: 5))
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = extra.isEmpty ? "trash-night" : "trash-daylight"
        picture.lifetime = .keepAlways
        add(picture)
        app.buttons["trash-delete"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["This can’t be undone."].waitForExistence(timeout: 5))
        let cancel = app.buttons["Cancel"].firstMatch.exists ? app.buttons["Cancel"].firstMatch : app.sheets.buttons["Cancel"].firstMatch
        if cancel.exists { cancel.tap() } else { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).tap() }
        let after = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        after.name = "after-cancel"
        after.lifetime = .keepAlways
        add(after)
        let hittable = NSPredicate(format: "isHittable == true")
        XCTAssertEqual(XCTWaiter().wait(for: [expectation(for: hittable, evaluatedWith: restore)], timeout: 8), .completed)
        restore.tap()
        XCTAssertTrue(app.staticTexts["Trash is empty"].waitForExistence(timeout: 5))
    }

    func testTrashRestoreInNight() { run([]) }
    func testTrashRestoreInDaylight() { run(["-uiTestingLight"]) }
}
