import XCTest

final class SearchLogUITests: XCTestCase {
    func testSearchSaysWhenSomethingLastHappenedAndWhatIsComingUp() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        // A to-do ticked off is something that last happened today, whatever the hour the test runs.
        for text in ["task Dentist", "Dentist in 3 weeks 9am"] {
            app.buttons["quick-add"].tap()
            let field = app.textFields["quick-add-field"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            field.typeText(text)
            app.buttons["quick-add-save"].tap()
        }
        app.tabBars.buttons["To do"].tap()
        let tick = app.buttons["Mark Dentist done"].firstMatch
        XCTAssertTrue(tick.waitForExistence(timeout: 5))
        tick.tap()
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["search"].tap()
        let field = app.textFields["search-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("dentist")
        XCTAssertTrue(app.staticTexts["Last time"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coming up"].exists)
        XCTAssertEqual(app.buttons.matching(identifier: "search-hit").count, 2)
        shot("search-log")
        app.buttons["search-hit"].firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["editor-title"].firstMatch.waitForExistence(timeout: 5))
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
