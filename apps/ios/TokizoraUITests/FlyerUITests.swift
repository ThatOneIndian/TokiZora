import XCTest

final class FlyerUITests: XCTestCase {
    private func launch(_ picture: String, _ extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-uiTestingPicture", picture] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        XCTAssertTrue(app.buttons["quick-add-photo"].waitForExistence(timeout: 5))
        app.buttons["quick-add-photo"].tap()
        return app
    }

    func testAFlyerGivesEventsToReviewEditAndAddAsOneStep() {
        let app = launch("flyer")
        let tick = app.buttons["scan-tick"].firstMatch
        XCTAssertTrue(tick.waitForExistence(timeout: 20))
        shot("flyer-results")
        app.buttons["scan-edit"].firstMatch.tap()
        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText(" night")
        app.buttons["editor-save"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'night'")).firstMatch.waitForExistence(timeout: 5), "the edit comes back to the list")
        app.buttons["scan-add"].tap()
        // The toast stays five seconds and one query can take that long on a CI simulator, so tap
        // Undo straight away; the toast showing is the sign that the events were added.
        let toast = app.buttons["toast-action"]
        XCTAssertTrue(toast.waitForExistence(timeout: 5))
        toast.tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label CONTAINS 'night'")).firstMatch
        XCTAssertTrue(card.waitForNonExistence(timeout: 5))
    }

    func testAPictureWithoutADateSaysSo() {
        let app = launch("blank")
        XCTAssertTrue(app.staticTexts["scan-none"].waitForExistence(timeout: 20))
        shot("flyer-none")
    }

    func testResultsInDaylightAtTheLargestText() {
        let app = launch("flyer", ["-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(app.buttons["scan-tick"].firstMatch.waitForExistence(timeout: 20))
        shot("flyer-results-daylight-largest-text")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
