import XCTest
import TokizoraCoreKit
@testable import Tokizora

final class YearLayoutTests: XCTestCase {
    private func bar(_ start: String, _ end: String, lane: Int, trip: Bool = false) -> YearPlan.Bar {
        decode(#"{"itemId":"\#(start)-\#(lane)","title":"x","startDate":"\#(start)","endDate":"\#(end)","isTrip":\#(trip),"lane":\#(lane)}"#)
    }

    private func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }

    func testWeeksFollowTheWeekStartAndCoverTheMonthOnce() {
        let monday = YearLayout.weeks(of: "2026-12", weekStart: .monday)
        XCTAssertEqual(monday.count, 5)
        XCTAssertEqual(monday[0], [nil, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"])
        XCTAssertEqual(monday.flatMap { $0 }.compactMap { $0 }.count, 31)
        let sunday = YearLayout.weeks(of: "2026-12", weekStart: .sunday)
        XCTAssertEqual(sunday[0].firstIndex { $0 != nil }, 2)
        XCTAssertEqual(YearLayout.weeks(of: "2026-02", weekStart: .monday).count, 5)
        XCTAssertEqual(YearLayout.weeks(of: "2027-02", weekStart: .monday).count, 4)
    }

    func testABarIsCutToTheWeekAndOnlyTwoLanesAreDrawn() {
        let week = YearLayout.weeks(of: "2026-12", weekStart: .monday)[1] // 7th to 13th
        let result = YearLayout.segments(of: [bar("2026-12-04", "2026-12-09", lane: 0, trip: true), bar("2026-12-10", "2026-12-10", lane: 1), bar("2026-12-08", "2026-12-09", lane: 2), bar("2027-01-01", "2027-01-02", lane: 0)], in: week)
        XCTAssertEqual(result.shown.map(\.from), [0, 3])
        XCTAssertEqual(result.shown.map(\.to), [2, 3])
        XCTAssertEqual(result.hidden, 1)
    }

    func testMarksOfAMonthAreCutToThreeWithTheRestCounted() {
        func mark(_ id: String, _ date: String) -> YearPlan.Mark { decode(#"{"itemId":"\#(id)","title":"t","date":"\#(date)","isUrgent":false}"#) }
        let marks = (1...5).map { mark("m\($0)", "2026-12-0\($0)") } + [mark("other", "2026-11-30")]
        let result = YearLayout.marks(marks, in: "2026-12")
        XCTAssertEqual(result.shown.map(\.itemId), ["m1", "m2", "m3"])
        XCTAssertEqual(result.more, 2)
    }
}

final class InsightsRangeTests: XCTestCase {
    func testWeekFollowsTheWeekStartAndMonthIsWhole() {
        XCTAssertEqual(InsightsView.range(of: "2026-12-16", month: false, weekStart: .monday).start, "2026-12-14")
        XCTAssertEqual(InsightsView.range(of: "2026-12-16", month: false, weekStart: .sunday).end, "2026-12-19")
        let month = InsightsView.range(of: "2026-02-10", month: true, weekStart: .monday)
        XCTAssertEqual([month.start, month.end], ["2026-02-01", "2026-02-28"])
    }
}
