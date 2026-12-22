import XCTest

/// Settings, Sync. `-uiTesting` gives the app no network and no Keychain.
final class SyncUITests: XCTestCase {
    func testSigningInWithoutAConnectionSaysSo() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTesting"]
        app.launch()
        let tab = app.tabBars.buttons["Settings"]
        XCTAssertTrue(tab.waitForExistence(timeout: 10))
        tab.tap()
        let row = app.buttons["sync"]
        for _ in 0..<12 where !(row.exists && row.isHittable && row.frame.maxY < app.tabBars.firstMatch.frame.minY) { app.swipeUp(velocity: .slow) }
        row.tap()
        let email = app.textFields["sync-email"]
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["sync-sign-in"].isEnabled)
        email.tap()
        email.typeText("me@example.com\n")
        app.secureTextFields["sync-password"].typeText("secret")
        shot("sync-sign-in")
        XCTAssertTrue(app.buttons["sync-sign-in"].isEnabled)
        app.secureTextFields["sync-password"].typeText("\n")
        XCTAssertTrue(app.staticTexts["sync-said"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["sync-said"].label, "Can’t reach Tokizora sync. Check your connection.")
    }

    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
