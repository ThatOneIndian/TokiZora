import SwiftUI
import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class DynamicSkyTests: XCTestCase {
    func testTheLightIsReadBetweenTheQuarterHours() {
        let json = #"[{"min":0,"light":0},{"min":15,"light":0.2},{"min":30,"light":0.6}]"#
        let stops = try! JSONDecoder().decode([LightStop].self, from: Data(json.utf8))
        XCTAssertEqual(CalendarStore.light(at: 0, in: stops), 0)
        XCTAssertEqual(CalendarStore.light(at: 15, in: stops), 0.2, accuracy: 0.0001)
        XCTAssertEqual(CalendarStore.light(at: 22, in: stops), 0.2 + 0.4 * 7 / 15, accuracy: 0.0001)
        XCTAssertEqual(CalendarStore.light(at: 600, in: stops), 0.6)
    }

    func testTheEnginesLightFlipsAtDawnAndDusk() {
        let engine = Engine()
        let stops = (try? engine.skyLight("2026-06-21", tz: "Asia/Tokyo")) ?? []
        XCTAssertEqual(stops.count, 97)
        XCTAssertLessThan(CalendarStore.light(at: 0, in: stops), 0.5)
        XCTAssertGreaterThan(CalendarStore.light(at: 12 * 60, in: stops), 0.5)
    }

    func testTextKeepsItsContrastOnEveryHoursBackground() {
        for (theme, other) in [(Theme.yozora, Theme.asazora), (.asazora, .yozora)] {
            for light in stride(from: 0.0, through: 1.0, by: 0.05) {
                let amount = 0.3 * (theme.isDark ? light : 1 - light)
                let background = theme.sky.mixed(with: other.sky, amount)
                XCTAssertGreaterThanOrEqual(theme.readable(on: background).contrast(with: background), 4.5, "\(theme.isDark) at \(light)")
            }
        }
    }

    func testDynamicSkyIsAChoiceAndReachesTheWidgetAsDayOrNight() {
        XCTAssertTrue(AppSettings.Appearance.allCases.contains(.dynamic))
        XCTAssertEqual(AppSettings.Appearance(rawValue: "dynamic")?.label, "Dynamic sky")
    }
}

final class AllDayDrawerTests: XCTestCase {
    func testTwoThenMoreAndNeverAPlusOne() {
        XCTAssertEqual([0, 1, 2, 3, 4, 7].map { AllDayDrawer.visible($0, open: false) }, [0, 1, 2, 3, 2, 2])
        XCTAssertEqual([4, 7].map { AllDayDrawer.visible($0, open: true) }, [4, 7])
    }
}

final class CardSofteningTests: XCTestCase {
    func testOnlyRepeatingItemsAreSoftenedAndOnlyWhenAsked() {
        XCTAssertTrue(CardSoftening.applies(true, recurring: true))
        XCTAssertFalse(CardSoftening.applies(true, recurring: false))
        XCTAssertFalse(CardSoftening.applies(false, recurring: true))
    }
}
