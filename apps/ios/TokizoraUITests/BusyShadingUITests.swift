import XCTest

final class BusyShadingUITests: XCTestCase {
    private func launch(_ arguments: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        return app
    }

    private func addLongDayAndOpenMonth(_ app: XCUIApplication) {
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Workshop tomorrow 9am 7h")
        app.buttons["quick-add-save"].tap()
        XCTAssertTrue(app.buttons["event-card"].firstMatch.waitForExistence(timeout: 5) || app.buttons["toast-action"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
    }

    private func check(_ app: XCUIApplication, _ suffix: String) {
        addLongDayAndOpenMonth(app)
        let cell = app.buttons.matching(NSPredicate(format: "label CONTAINS 'very busy' AND label CONTAINS 'Workshop'")).firstMatch
        XCTAssertTrue(cell.waitForExistence(timeout: 5))
        shot("month-busy-\(suffix)")

        app.tabBars.buttons["Settings"].tap()
        let toggle = app.switches["shade-busy"].firstMatch
        var swipes = 0
        while !toggle.exists || !toggle.isHittable, swipes < 6 { app.swipeUp(); swipes += 1 }
        XCTAssertEqual(toggle.value as? String, "1", "on by default")
        toggle.switches.firstMatch.tap()
        app.tabBars.buttons["Calendar"].tap()
        app.buttons["view-month"].tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Workshop' AND NOT label CONTAINS 'busy'")).firstMatch.waitForExistence(timeout: 5))
        shot("month-plain-\(suffix)")
    }

    func testAFullDayIsShadedAndSpokenAndTheSwitchTurnsItOffInYozora() { check(launch(), "yozora") }
    func testAFullDayIsShadedAndSpokenAndTheSwitchTurnsItOffInAsazora() { check(launch(["-uiTestingLight"]), "asazora") }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
