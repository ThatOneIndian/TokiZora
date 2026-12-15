import XCTest

final class SkyUITests: XCTestCase {
    private func run(_ arguments: [String], _ suffix: String) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)", "-AppleLocale", "en_GB"] + arguments
        app.launch()
        XCTAssertTrue(app.buttons["view-day"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.descendants(matching: .any)["sky-line"].exists, "off until chosen")

        app.tabBars.buttons["Settings"].tap()
        let setting = app.descendants(matching: .any)["sky-setting"].firstMatch
        var swipes = 0
        while !setting.exists || !setting.isHittable, swipes < 6 { app.swipeUp(); swipes += 1 }
        setting.tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("Tokyo")
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'sky-city-' AND label CONTAINS 'Tokyo'")).firstMatch.tap()

        let bands = app.switches["sky-bands"].firstMatch
        XCTAssertTrue(bands.waitForExistence(timeout: 5))
        if !bands.isHittable { app.swipeUp() }
        bands.switches.firstMatch.tap()
        app.tabBars.buttons["Calendar"].tap()
        let line = app.descendants(matching: .any)["sky-line"].firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        XCTAssertTrue(line.label.contains("lit. Sunrise"), line.label)
        shot("sky-day-\(suffix)")
        line.tap()
        XCTAssertTrue(app.navigationBars["Sky"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Sunrise"].exists)
        shot("sky-card-\(suffix)")
        app.buttons["Close"].tap()
        app.buttons["view-month"].tap()
        shot("sky-month-\(suffix)")
    }

    func testTheMoonAndSunLineAppearsInYozora() { run([], "yozora") }
    func testTheMoonAndSunLineAppearsInAsazora() { run(["-uiTestingLight"], "asazora") }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
