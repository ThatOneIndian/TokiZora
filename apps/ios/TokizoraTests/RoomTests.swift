import XCTest
@testable import Tokizora

final class RoomTests: XCTestCase {
    func testOnlyTheWindowOfAnIPadDecides() {
        XCTAssertEqual(Room.of(CGSize(width: 402, height: 874), isPad: false), .phone)
        XCTAssertEqual(Room.of(CGSize(width: 956, height: 440), isPad: false), .phone, "an iPhone on its side")
        XCTAssertEqual(Room.of(CGSize(width: 820, height: 1180), isPad: true), .wide)
        XCTAssertEqual(Room.of(CGSize(width: 744, height: 1133), isPad: true), .wide, "the smallest iPad upright")
        XCTAssertEqual(Room.of(CGSize(width: 1180, height: 820), isPad: true), .panel)
        XCTAssertEqual(Room.of(CGSize(width: 1032, height: 1376), isPad: true), .panel, "the largest iPad has the room upright too")
        XCTAssertEqual(Room.of(CGSize(width: 590, height: 820), isPad: true), .phone, "half an iPad")
    }

    func testALineForMoreIsKeptOnlyWhenNeeded() {
        XCTAssertEqual(WideMonthLayout.shown(3, room: 80), 3)
        XCTAssertEqual(WideMonthLayout.shown(4, room: 80), 2)
        XCTAssertEqual(WideMonthLayout.shown(4, room: 10), 1, "one at least")
        XCTAssertEqual(WideMonthLayout.shown(0, room: 80), 0)
        XCTAssertEqual(WideMonthLayout.shown(3, room: 80, scale: 1.5), 1)
    }

    func testFullHoursAreShortOnlyWithAMAndPM() {
        XCTAssertEqual(WideMonthLayout.time("9:00 AM", hour12: true), "9 AM")
        XCTAssertEqual(WideMonthLayout.time("9:30 AM", hour12: true), "9:30 AM")
        XCTAssertEqual(WideMonthLayout.time("09:00", hour12: false), "09:00")
    }
}
