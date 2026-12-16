import XCTest

/// Backup and restore through the screens. The Files picker is another process, so `-uiTestingBackups`
/// gives the app a temporary folder of its own and makes Restore… take the newest copy in it.
final class BackupUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-uiTestingBackups"] + extra
        app.launch()
        return app
    }

    private func settings(_ app: XCUIApplication) {
        let tab = app.tabBars.buttons["Settings"]
        XCTAssertTrue(tab.waitForExistence(timeout: 10))
        tab.tap()
    }

    /// Scrolls the form until `element` can be tapped (rows below the screen are not built yet).
    private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
        // A row behind the floating tab bar counts as hittable, but the tap goes to the bar.
        let bar = app.tabBars.firstMatch
        func isClear() -> Bool { element.exists && element.isHittable && (!bar.exists || !bar.isHittable || element.frame.maxY < bar.frame.minY) }
        var tries = 0
        while !isClear() && tries < 20 {
            if tries < 10 { app.swipeUp(velocity: .slow) } else { app.swipeDown(velocity: .slow) }
            tries += 1
        }
        XCTAssertTrue(isClear(), app.debugDescription)
    }

    private func card(_ app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
    }

    func testRestoreReplacesTheCalendarAndBringBackUndoesIt() {
        let app = launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist 2pm 1h")
        app.buttons["quick-add-save"].tap()
        let dentist = card(app)
        if !dentist.waitForExistence(timeout: 5) { app.swipeLeft() } // After 14:00 the parser picks tomorrow.
        XCTAssertTrue(dentist.waitForExistence(timeout: 5))

        settings(app)
        reveal(app.buttons["backup-now"], in: app)
        app.buttons["backup-now"].tap()
        let last = app.staticTexts["backup-last"]
        XCTAssertTrue(last.waitForExistence(timeout: 10))
        XCTAssertTrue(last.label.hasPrefix("Last copy: "), last.label)
        XCTAssertTrue(app.staticTexts["backup-folder"].exists || app.otherElements["backup-folder"].exists || app.descendants(matching: .any)["backup-folder"].exists)
        shot("backup-section-yozora")

        // Delete the event.
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(dentist.waitForExistence(timeout: 5))
        dentist.tap()
        let delete = app.buttons["editor-delete"]
        reveal(delete, in: app)
        delete.tap()
        XCTAssertTrue(dentist.waitForNonExistence(timeout: 5))
        // Something else in its place: an empty calendar has nothing to keep, so no "before" copy.
        app.buttons["quick-add"].tap()
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Gym 3pm 1h")
        app.buttons["quick-add-save"].tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))

        settings(app)
        reveal(app.buttons["backup-restore"], in: app)
        app.buttons["backup-restore"].tap()
        let question = app.alerts["Replace your calendar with this backup?"]
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        XCTAssertTrue(question.staticTexts.matching(NSPredicate(format: "label ENDSWITH 'What you have now is kept first.' AND label CONTAINS '1 event' AND label BEGINSWITH 'Made '")).firstMatch.exists, question.debugDescription)
        XCTAssertTrue(question.buttons["Cancel"].exists)
        shot("backup-question")
        question.buttons["Cancel"].tap()
        XCTAssertFalse(app.descendants(matching: .any)["backup-before-restore"].exists, "cancelling restored nothing")

        app.buttons["backup-restore"].tap()
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        question.buttons["Restore"].tap()
        let before = app.descendants(matching: .any)["backup-before-restore"].firstMatch
        reveal(before, in: app)
        XCTAssertTrue(before.label.hasPrefix("Before the last restore · "), before.label)
        shot("backup-before-restore")
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(dentist.waitForExistence(timeout: 5), "the event is back")

        settings(app)
        reveal(app.buttons["backup-bring-back"], in: app)
        app.buttons["backup-bring-back"].tap()
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        question.buttons["Restore"].tap()
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(dentist.waitForNonExistence(timeout: 5), "bringing back the old calendar removes it again")
    }

    /// Apple's own picker, for once: what it hands back must end up as the folder. The copy lands in the
    /// simulator's On My iPhone, where pruning keeps it at eight.
    func testAFolderChosenInTheFilesPickerGetsACopy() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dentist tomorrow 2pm 1h")
        app.buttons["quick-add-save"].tap()
        settings(app)
        reveal(app.buttons["backup-choose-folder"], in: app)
        app.buttons["backup-choose-folder"].tap()

        // The picker opens where it was left: on Recents with a Browse tab, in the list of places, or
        // already in the folder. When none of them shows, the failure prints what the app can see.
        let browse = app.tabBars.buttons["Browse"].firstMatch
        let place = app.cells.matching(NSPredicate(format: "label CONTAINS 'On My iPhone'")).firstMatch
        let open = app.buttons["Open"].firstMatch
        let shown = NSPredicate { _, _ in browse.exists || place.exists || open.exists }
        // The first time on a fresh simulator, Files takes a long while to bring the picker up.
        let picker = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: shown, object: nil)], timeout: 60)
        XCTAssertEqual(picker, .completed, "the Files picker did not show: \(app.debugDescription)")
        if browse.exists { browse.tap() }
        if place.waitForExistence(timeout: 5) { place.tap() }
        XCTAssertTrue(open.waitForExistence(timeout: 5), app.debugDescription)
        expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: open)
        waitForExpectations(timeout: 10)
        open.tap()

        XCTAssertTrue(app.descendants(matching: .any)["backup-last"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["backup-stop"].exists)
        let name = app.staticTexts["On My iPhone"]
        XCTAssertTrue(name.exists || app.descendants(matching: .any)["backup-folder"].firstMatch.debugDescription.contains("On My iPhone"))
        shot("backup-real-folder")
    }

    func testTheSectionInBothThemesAndLargeText() {
        var app = launch()
        settings(app)
        reveal(app.buttons["backup-choose-folder"], in: app)
        shot("backup-yozora")
        app.swipeDown(); app.swipeDown(); app.swipeDown()
        app.buttons["theme"].tap()
        app.buttons["Asazora"].tap()
        reveal(app.buttons["backup-choose-folder"], in: app)
        shot("backup-asazora")
        app.terminate()

        app = launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"])
        settings(app)
        reveal(app.buttons["backup-restore"], in: app)
        shot("backup-large-text-1")
        app.swipeUp()
        shot("backup-large-text-2")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
