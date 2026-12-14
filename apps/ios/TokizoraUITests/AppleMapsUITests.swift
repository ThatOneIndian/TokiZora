import XCTest

/// `-uiTesting` stands in a fake for Apple Maps, which always says 17 minutes; the demo estimates differ.
final class AppleMapsUITests: XCTestCase {
    func testWithAppleMapsOnTravelComesFromItAndTheDemoWordingGoes() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting", "-AppleLanguages", "(en)"]
        app.launch()
        app.tabBars.buttons["Settings"].tap()
        let travel = app.switches["travel-toggle"].firstMatch
        app.swipeUp()
        XCTAssertTrue(travel.waitForExistence(timeout: 5))
        travel.switches.firstMatch.tap()
        let home = app.textFields["travel-home"]
        XCTAssertTrue(home.waitForExistence(timeout: 5))
        home.tap()
        home.typeText("12 Oak Street\n")
        let maps = app.switches["travel-maps"].firstMatch
        XCTAssertTrue(maps.waitForExistence(timeout: 5))
        shot("maps-off")
        maps.switches.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Addresses of your events are sent to Apple to work out the trip."].waitForExistence(timeout: 5))
        shot("maps-on")

        app.tabBars.buttons["Calendar"].tap()
        app.swipeLeft()
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).tap()
        let title = app.descendants(matching: .any)["editor-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText("Lunch")
        let auto = app.switches["editor-travel"].firstMatch
        while !auto.exists || !auto.isHittable { app.swipeUp() }
        auto.switches.firstMatch.tap()
        let place = app.textFields["Location"]
        while !place.exists || !place.isHittable { app.swipeUp() }
        place.tap()
        place.typeText("Cafe Luna")
        app.buttons["editor-save"].tap()
        let card = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Lunch' AND label CONTAINS '17 minutes travel before'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10), "the fake's 17 minutes, not a demo estimate")
        shot("maps-day")
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
