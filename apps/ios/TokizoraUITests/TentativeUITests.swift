import XCTest

final class TentativeUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Dinner tomorrow 7pm 1h tentative")
        let preview = app.descendants(matching: .any)["quick-add-preview"].firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        XCTAssertTrue(preview.label.contains("Tentative"), preview.label)
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dinner' AND label CONTAINS 'tentative'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        XCTAssertTrue(card.staticTexts["Dinner ?"].exists || card.label.hasPrefix("Dinner, tentative"))
        var scrolls = 0
        while !card.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        shot(extra.isEmpty ? "tentative-night" : "tentative-daylight")
        if extra.isEmpty {
            card.tap()
            let toggle = app.switches["editor-tentative"].firstMatch
            var scrolls = 0
            while !toggle.exists || !toggle.isHittable, scrolls < 10 { app.swipeUp(); scrolls += 1 }
            XCTAssertEqual(toggle.value as? String, "1")
        }
    }

    func testTentativeInNight() { run([]) }
    func testTentativeInDaylight() { run(["-uiTestingLight"]) }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
