import XCTest

final class RepeatUITests: XCTestCase {
    private func run(_ extra: [String]) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"] + extra
        app.launch()
        app.buttons["quick-add"].tap()
        let field = app.textFields["quick-add-field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Anniversary tomorrow 7pm 1h")
        app.buttons["quick-add-save"].tap()
        let card = app.buttons.matching(identifier: "event-card").matching(NSPredicate(format: "label BEGINSWITH 'Anniversary'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 5))
        var scrolls = 0
        while !card.isHittable, scrolls < 6 { app.swipeUp(); scrolls += 1 }
        card.tap()
        let repeats = app.buttons["editor-repeat"].firstMatch
        scrolls = 0
        while !repeats.exists || !repeats.isHittable, scrolls < 10 { app.swipeUp(); scrolls += 1 }
        repeats.tap()
        app.buttons["Every year"].firstMatch.tap()
        let counts = app.switches["editor-counts-from"].firstMatch
        XCTAssertTrue(counts.waitForExistence(timeout: 5))
        counts.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertTrue(app.steppers["editor-counts-from-year"].firstMatch.waitForExistence(timeout: 5))
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = extra.isEmpty ? "counts-from-night" : "counts-from-daylight"
        picture.lifetime = .keepAlways
        add(picture)
    }

    func testYearlyCountsFromInNight() { run([]) }
    func testYearlyCountsFromInDaylight() { run(["-uiTestingLight"]) }
}
