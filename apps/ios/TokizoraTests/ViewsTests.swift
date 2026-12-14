import SwiftUI
import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class ViewsTests: XCTestCase {
    func testTheWeekShowsFewerDaysAsTheTextGrowsAndMoreWhenTurned() {
        typealias L = WeekLayout
        XCTAssertEqual([L.days(isLandscape: false, size: .large), L.days(isLandscape: false, size: .accessibility1), L.days(isLandscape: false, size: .accessibility5)], [3, 2, 1])
        XCTAssertEqual([L.days(isLandscape: true, size: .large), L.days(isLandscape: true, size: .accessibility2), L.days(isLandscape: true, size: .accessibility5)], [7, 3, 2])
    }

    func testAFullWeekStartsOnTheWeekStartAndFewerDaysOnTheChosenDay() {
        // 2026-12-16 is a Wednesday.
        XCTAssertEqual(WeekLayout.first(of: "2026-12-16", count: 7, weekStart: .monday), "2026-12-14")
        XCTAssertEqual(WeekLayout.first(of: "2026-12-16", count: 7, weekStart: .sunday), "2026-12-13")
        XCTAssertEqual(WeekLayout.first(of: "2026-12-16", count: 3, weekStart: .monday), "2026-12-16")
    }

    func testTheChosenViewIsRememberedAndDayIsTheFirst() {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        XCTAssertEqual(AppSettings(defaults: defaults).calendarMode, .day)
        AppSettings(defaults: defaults).calendarMode = .agenda
        XCTAssertEqual(AppSettings(defaults: defaults).calendarMode, .agenda)
    }

    func testTheAgendaFoldsEmptyDaysKeepsTodayAndListsATripOnEachDay() throws {
        let engine = Engine()
        var trip = CalendarItem(id: "trip", title: "Kyoto", timeMode: .allDay(startDate: "2026-12-15", endDate: "2026-12-16"))
        trip.kind = .context
        _ = try engine.save(trip)
        _ = try engine.save(CalendarItem(id: "a", title: "Dentist", timeMode: .fixedUtc(startUtc: "2026-12-19T14:00:00Z", endUtc: "2026-12-19T15:00:00Z")))
        let days = try engine.range("2026-12-14", "2026-12-22", tz: "UTC").days
        let blocks = AgendaList.blocks(days: days, today: "2026-12-14")
        XCTAssertEqual(blocks.map(\.id), ["2026-12-14", "2026-12-15", "2026-12-16", "quiet-2026-12-17-2026-12-18", "2026-12-19", "quiet-2026-12-20-2026-12-22"])
        guard case let .day(_, today) = blocks[0], case let .day(_, second) = blocks[2], case let .day(_, dentist) = blocks[4] else { return XCTFail() }
        XCTAssertTrue(today.isEmpty, "today has its own block even with nothing on it")
        XCTAssertEqual(second.map(\.title), ["✦ Kyoto"])
        XCTAssertEqual(dentist.map(\.title), ["Dentist"])
        XCTAssertTrue(blocks[3].contains("2026-12-18"))
        XCTAssertFalse(blocks[3].contains("2026-12-19"))
    }

    func testTheQuietLineAndTheHeadingsAreWrittenForPeople() {
        XCTAssertEqual(AgendaList.quietLine(from: "2026-12-16", to: "2026-12-18"), "Nothing planned · Wed 16 – Fri 18 Dec")
        XCTAssertEqual(AgendaList.quietLine(from: "2026-12-16", to: "2026-12-16"), "Nothing planned · Wed 16 Dec")
        XCTAssertEqual(AgendaList.quietLine(from: "2026-12-30", to: "2027-01-02"), "Nothing planned · Wed 30 Dec – Sat 2 Jan")
        XCTAssertEqual(["2026-12-14", "2026-12-15", "2026-12-18"].map { AgendaList.heading($0, today: "2026-12-14") }, ["Today · Mon 14 Dec", "Tomorrow · Tue 15 Dec", "Fri 18 Dec"])
    }
}
