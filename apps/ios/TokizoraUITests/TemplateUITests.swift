import XCTest

final class TemplateUITests: XCTestCase {
    private func launch(_ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        return app
    }

    /// An event for tomorrow, opened in its form.
    private func openGym(_ app: XCUIApplication) {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Gym tomorrow 6pm 75m +10m prep")
        app.buttons["quick-add-save"].tap()
        app.swipeLeft()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Gym'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        card.tap()
    }

    func testSavingATemplateOffersItInQuickAddAndOneTapStartsAnEvent() {
        let app = launch()
        openGym(app)
        let save = app.buttons["editor-template"]
        var scrolls = 0
        while !save.exists || !save.isHittable, scrolls < 10 { app.swipeUp(); scrolls += 1 }
        save.tap()
        let name = app.alerts.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        XCTAssertEqual("\(name.value ?? "")", "Gym", "the title is suggested")
        shot("template-name")
        app.alerts.buttons["Save"].tap()
        let saved = app.staticTexts["editor-template-saved"]
        scrolls = 0
        while !saved.exists || !saved.isHittable, scrolls < 4 { app.swipeUp(); scrolls += 1 }
        XCTAssertTrue(saved.exists)
        shot("template-saved-note")
        app.buttons["Cancel"].tap()

        app.buttons["quick-add"].tap()
        let chip = app.buttons["template-chip"].firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 5))
        shot("quick-add-chips")
        chip.tap()
        let field = app.textFields["quick-add-field"]
        field.typeText("friday 7am")
        let preview = app.descendants(matching: .any)["quick-add-preview"].firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        XCTAssertTrue(preview.label.contains("From the template “Gym”"), preview.label)
        XCTAssertTrue(preview.label.contains("10m prep"), preview.label)
        XCTAssertFalse(chip.exists, "the chips go once something besides a name is typed")
        shot("quick-add-from-template")
        app.buttons["quick-add-save"].tap()
        app.buttons["toast-action"].tap() // One undo step takes the event away again.
        XCTAssertTrue(app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Gym'")).count <= 1)
    }

    func testTheTemplatesPageRenamesAndDeletesWithUndo() {
        let app = launch()
        openGym(app)
        let save = app.buttons["editor-template"]
        var scrolls = 0
        while !save.exists || !save.isHittable, scrolls < 10 { app.swipeUp(); scrolls += 1 }
        save.tap()
        app.alerts.buttons["Save"].tap()
        app.buttons["Cancel"].tap()

        app.tabBars.buttons["Settings"].tap()
        scrolls = 0
        let link = app.descendants(matching: .any)["calendars"].firstMatch
        while !link.exists || !link.isHittable, scrolls < 8 { app.swipeUp(); scrolls += 1 }
        link.tap()
        let templates = app.buttons["templates"]
        scrolls = 0
        while !templates.exists || !templates.isHittable, scrolls < 8 { app.swipeUp(); scrolls += 1 }
        templates.tap()
        let row = app.buttons["template-row"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("/Gym"), row.label)
        shot("templates-page")
        row.tap()
        let name = app.textFields["template-edit-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        shot("template-edit")
        name.tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3) + "leg day")
        app.buttons["template-save"].tap()
        XCTAssertTrue(app.buttons["template-row"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["template-row"].firstMatch.label.contains("/leg day"), app.buttons["template-row"].firstMatch.label)

        app.buttons["template-row"].firstMatch.swipeLeft()
        app.buttons["Delete"].tap()
        XCTAssertTrue(app.staticTexts["No templates yet"].waitForExistence(timeout: 5))
        shot("templates-empty")
        app.buttons["toast-action"].tap()
        XCTAssertTrue(app.buttons["template-row"].firstMatch.waitForExistence(timeout: 5))
    }

    func testTheTemplatesPageInDaylightAtTheLargestText() {
        let app = launch(["-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        openGym(app)
        let save = app.buttons["editor-template"]
        var scrolls = 0
        while !save.exists || !save.isHittable, scrolls < 14 { app.swipeUp(); scrolls += 1 }
        save.tap()
        app.alerts.buttons["Save"].tap()
        app.buttons["Cancel"].tap()
        app.buttons["quick-add"].tap()
        XCTAssertTrue(app.buttons["template-chip"].firstMatch.waitForExistence(timeout: 5))
        shot("quick-add-chips-daylight-largest-text")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
