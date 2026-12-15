import XCTest

final class AllDayDrawerUITests: XCTestCase {
    func testFourAllDayItemsShowTwoThenOpenInPlaceAndClose() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        for name in ["Alpha", "Bravo", "Charlie", "Delta"] {
            app.buttons["quick-add"].tap()
            let field = app.textFields["quick-add-field"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            field.typeText("\(name) all day today")
            app.buttons["quick-add-save"].tap()
        }
        let banners = app.buttons.matching(identifier: "all-day-banner")
        XCTAssertTrue(banners.firstMatch.waitForExistence(timeout: 5))
        XCTAssertEqual(banners.count, 2)
        shot("all-day-closed")
        app.buttons["all-day-toggle"].tap()
        XCTAssertEqual(banners.count, 4)
        XCTAssertTrue(app.buttons["all-day-toggle"].label.contains("fewer"))
        shot("all-day-open")
        app.buttons["all-day-toggle"].tap()
        XCTAssertEqual(banners.count, 2)
        XCTAssertTrue(app.buttons["all-day-toggle"].label.contains("2 more"))
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
