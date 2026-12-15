import XCTest

final class DynamicSkyUITests: XCTestCase {
    func testDynamicSkyCanBeChosenAndTheDayStillReads() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
        app.launch()
        app.tabBars.buttons["Settings"].tap()
        let theme = app.buttons["theme"]
        XCTAssertTrue(theme.waitForExistence(timeout: 5))
        theme.tap()
        app.buttons["Dynamic sky"].tap()
        XCTAssertTrue(theme.label.contains("Dynamic sky") || (theme.value as? String ?? "").contains("Dynamic sky"))
        shot("dynamic-settings")
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(app.buttons["view-day"].waitForExistence(timeout: 5))
        shot("dynamic-day")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
