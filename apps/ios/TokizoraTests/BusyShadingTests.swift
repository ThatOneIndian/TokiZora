import SwiftUI
import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class BusyShadingTests: XCTestCase {
    private func rgb(_ color: Color) -> [Double] {
        var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a)
        return [r, g, b, a]
    }

    /// `top` laid over `base`, as the screen blends them.
    private func over(_ top: Color, _ base: [Double]) -> [Double] {
        let t = rgb(top)
        return (0..<3).map { t[$0] * t[3] + base[$0] * (1 - t[3]) } + [1]
    }

    private func luminance(_ c: [Double]) -> Double {
        let l = c.prefix(3).map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
    }

    private func contrast(_ a: [Double], _ b: [Double]) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    func testTheShadeGrowsInThreeQuietSteps() {
        for theme in [Theme.yozora, .asazora] {
            let alphas = (0...3).map { rgb(theme.busyShade($0))[3] }
            XCTAssertEqual(alphas[0], 0)
            XCTAssertTrue(zip(alphas, alphas.dropFirst()).allSatisfy { $0 < $1 })
            XCTAssertLessThanOrEqual(alphas[3], 0.141, "never louder than the gold-soft token")
            XCTAssertEqual(rgb(theme.busyShade(9))[3], alphas[3], accuracy: 0.0001)
        }
    }

    /// Titles and numbers on the fullest day, in both themes: ordinary text needs 4.5.
    func testTextStaysReadableOnTheBusiestDay() {
        for theme in [Theme.yozora, .asazora] {
            let cell = over(theme.busyShade(3), rgb(theme.sky))
            for (name, ink) in [("title", theme.textPrimary), ("number", theme.textSecondary), ("more", theme.textSecondary), ("today", theme.goldText)] {
                XCTAssertGreaterThanOrEqual(contrast(rgb(ink), cell), 4.5, "\(name) in \(theme.isDark ? "Yozora" : "Asazora")")
            }
            // A pill of any calendar colour on the shade, with its title.
            for accent in [theme.blue, theme.teal, theme.rose, theme.gold, theme.coral] {
                let pill = over(accent.opacity(theme.isDark ? 0.22 : 0.16), cell)
                XCTAssertGreaterThanOrEqual(contrast(rgb(theme.textPrimary), pill), 4.5, "pill in \(theme.isDark ? "Yozora" : "Asazora")")
            }
        }
    }

    func testTheSwitchIsOnUntilTurnedOffAndIsRemembered() {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        XCTAssertTrue(AppSettings(defaults: defaults).shadeBusyDays)
        AppSettings(defaults: defaults).shadeBusyDays = false
        XCTAssertFalse(AppSettings(defaults: defaults).shadeBusyDays)
    }

    func testAnOlderWidgetCopyShadesAndTheLevelsAreSpoken() throws {
        let old = #"{"snapshot":"{}","appearance":"yozora"}"#
        XCTAssertNil(try JSONDecoder().decode(WidgetData.self, from: Data(old.utf8)).shadeBusy)
        let engine = Engine()
        _ = try engine.save(CalendarItem(id: "a", title: "Workshop", timeMode: .fixedUtc(startUtc: "2026-12-14T09:00:00Z", endUtc: "2026-12-14T11:00:00Z")))
        _ = try engine.save(CalendarItem(id: "b", title: "Away", timeMode: .fixedUtc(startUtc: "2026-12-15T09:00:00Z", endUtc: "2026-12-15T17:00:00Z")))
        let days = try engine.month("2026-12", tz: "UTC").days
        func word(_ date: String) -> String? { days.first { $0.date == date }?.busyWord }
        XCTAssertEqual([word("2026-12-13"), word("2026-12-14"), word("2026-12-15")], [nil, nil, "very busy"])
        _ = try engine.save(CalendarItem(id: "c", title: "Class", timeMode: .fixedUtc(startUtc: "2026-12-16T09:00:00Z", endUtc: "2026-12-16T12:30:00Z")))
        XCTAssertEqual(try engine.month("2026-12", tz: "UTC").days.first { $0.date == "2026-12-16" }?.busyWord, "busy")
    }
}
