import XCTest

final class DayNotesUITests: XCTestCase {
    func testANoteCanBeAddedEditedInPlaceAndDeletedByEmptyingIt() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        app.buttons["more"].tap()
        app.buttons["add-note"].tap()
        let field = app.textFields["day-note-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Rain in the afternoon")
        shot("note-writing")
        app.buttons["day-note-save"].tap()
        let line = app.buttons["day-note"]
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        XCTAssertTrue(line.label.contains("Rain in the afternoon"))
        shot("note-line")
        line.tap()
        let edit = app.textFields["day-note-field"]
        XCTAssertTrue(edit.waitForExistence(timeout: 5))
        edit.press(forDuration: 1.0)
        app.menuItems["Select All"].tap()
        edit.typeText(XCUIKeyboardKey.delete.rawValue)
        app.buttons["day-note-save"].tap()
        XCTAssertTrue(app.buttons["day-note"].waitForNonExistence(timeout: 5))
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
