import XCTest

final class CaptureUITests: XCTestCase {
    private func launch(_ extra: [String]) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        return app
    }

    func testSharedTextIsReviewedThenTakenInWithUndo() {
        let app = launch(["-uiTestingShare", "Dentist tomorrow 2pm 1h"])
        let preview = app.descendants(matching: .any)["quick-add-preview"].firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        XCTAssertTrue(preview.label.contains("Dentist") && preview.label.contains("example.com/flyer"), preview.label)
        shot("share-sheet")
        app.buttons["share-add"].tap()
        let toast = app.staticTexts["Added “Dentist” from Share."]
        XCTAssertTrue(toast.waitForExistence(timeout: 5))
        shot("share-added")
        app.buttons["toast-action"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertFalse(card.exists)
    }

    func testShareSheetInDaylightAtTheLargestText() {
        let app = launch(["-uiTestingShare", "Dentist tomorrow 2pm 1h", "-uiTestingLight", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(app.buttons["share-add"].waitForExistence(timeout: 5))
        shot("share-sheet-daylight-largest-text")
        app.buttons["share-cancel"].tap()
        XCTAssertTrue(app.buttons["quick-add"].waitForExistence(timeout: 5))
    }

    func testAShortcutOpensQuickAddFilledIn() {
        let app = launch(["-uiTestingQuickAdd", "Lunch with Sam friday 1pm"])
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertEqual(field.value as? String, "Lunch with Sam friday 1pm")
        XCTAssertTrue(app.descendants(matching: .any)["quick-add-preview"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons.matching(identifier: "event-card").firstMatch.exists, "nothing is added until confirmed")
        shot("quick-add-from-shortcut")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
