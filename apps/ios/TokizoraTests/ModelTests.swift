import UIKit
import XCTest
import TokizoraCoreKit
@testable import Tokizora

final class ModelTests: XCTestCase {
    private let la = TimeZone(identifier: "America/Los_Angeles")!
    private let tokyo = TimeZone(identifier: "Asia/Tokyo")!

    private func event(_ title: String, _ start: String, _ end: String) -> CalendarItem {
        CalendarItem(id: title, title: title, timeMode: .fixedUtc(startUtc: start, endUtc: end))
    }

    /// An edit sends the whole item back, so a field Swift does not know would be erased.
    func testEveryEngineFieldSurvivesASwiftEdit() throws {
        let json = """
        {"version":1,"items":[{"id":"a","calendarId":"work","externalId":"ext","icalUid":"uid","kind":"event","title":"T",
        "notes":"n","location":"l","timeMode":{"kind":"fixedUtc","startUtc":"2026-12-12T17:00:00Z","endUtc":"2026-12-12T18:00:00Z"},
        "buffers":{"prepMin":1,"travelMin":2,"recoveryMin":3},"rrule":"FREQ=DAILY","recurrenceMasterId":null,"originalStartUtc":null,
        "isCancelled":false,"isCompleted":true,"checklist":[{"id":"c","label":"x","done":true}],"colorHex":"#E684A7","syncState":"localOnly",
        "importSource":{"uid":"u","recurrenceId":"r","calendarName":"Cal","importId":"i"},"alertLeadMin":60,"originTz":"Asia/Tokyo","recurrenceTzMode":"followCurrent"}]}
        """
        func fields(_ snapshot: String) throws -> NSDictionary {
            let root = try JSONSerialization.jsonObject(with: Data(snapshot.utf8)) as? [String: Any]
            return try XCTUnwrap((root?["items"] as? [NSDictionary])?.first)
        }
        let engine = try Engine(snapshot: json)
        let before = try fields(engine.snapshot())
        XCTAssertEqual(before.count, 22, "CalendarItem gained a field: add it to Models.swift")
        _ = try engine.update(XCTUnwrap(engine.item("a")))
        XCTAssertEqual(try fields(engine.snapshot()), before)
    }

    func testQuickAddParsesAndProjects() throws {
        let engine = Engine()
        let parsed = try engine.parse("Dentist 2pm 1h +25m drive", nowLocal: "2026-12-12T09:00:00", tz: la.identifier)
        XCTAssertEqual(parsed.draft.title, "Dentist")
        XCTAssertEqual(parsed.draft.buffers.travelMin, 25)
        _ = try engine.save(parsed.draft)
        let day = try engine.day("2026-12-12", tz: la.identifier, quiet: .init(collapsed: true, pxPerHour: 64, seamPx: 36))
        XCTAssertEqual(day.timedItems.map(\.startLabel), ["14:00"])
        let scale = GridScale(quiet: day.quietHours, hour: 64)
        XCTAssertEqual(scale.y(14 * 60), day.timedItems[0].coreSpan.topPx, accuracy: 0.01, "grid lines must match the engine's layout")
        XCTAssertEqual(scale.minute(scale.y(14 * 60) + 1), 14 * 60)

        // Dragging: whole quarter hours, both ways, at least one, and never into the folded hours.
        func drag(_ from: Int, _ to: Int) -> Range<Int> { scale.span(from: scale.y(from), to: scale.y(to)) }
        XCTAssertEqual(drag(842, 927), 840..<930)
        XCTAssertEqual(drag(927, 842), 840..<930)
        XCTAssertEqual(drag(1440, 1440), 1425..<1440)
        XCTAssertEqual(drag(480, 100), 360..<480)
        XCTAssertEqual(scale.holdSpan(at: scale.y(847)), 840..<900)
    }

    func testEditingAndDeletingOneOccurrenceLeavesTheSeries() throws {
        let engine = Engine()
        var series = event("Standup", "2026-12-07T17:00:00Z", "2026-12-07T17:30:00Z")
        series.rrule = "FREQ=DAILY"
        series.originTz = la.identifier
        _ = try engine.save(series)
        func occurrence(_ day: String) throws -> CalendarItem? {
            try engine.day(day, tz: la.identifier, quiet: .init(collapsed: true, pxPerHour: 64, seamPx: 36)).timedItems.first?.item
        }
        var one = try XCTUnwrap(occurrence("2026-12-09"))
        one.title = "Standup (moved)"
        _ = try engine.save(one)
        XCTAssertEqual(try occurrence("2026-12-09")?.title, "Standup (moved)")
        XCTAssertEqual(try occurrence("2026-12-10")?.title, "Standup")

        _ = try engine.remove(XCTUnwrap(occurrence("2026-12-09")))
        _ = try engine.remove(XCTUnwrap(occurrence("2026-12-10")))
        XCTAssertNil(try occurrence("2026-12-09"), "deleting an edited occurrence must not bring the original back")
        XCTAssertNil(try occurrence("2026-12-10"))
        XCTAssertEqual(try occurrence("2026-12-11")?.title, "Standup")
    }

    func testDraggingAnEventSnapsAndStopsAtQuietHours() throws {
        let engine = Engine()
        _ = try engine.create(event("Lunch", "2026-12-12T20:10:00Z", "2026-12-12T21:10:00Z"))
        let day = try engine.day("2026-12-12", tz: la.identifier, quiet: .init(collapsed: true, pxPerHour: 64, seamPx: 36))
        let (scale, lunch) = (GridScale(quiet: day.quietHours, hour: 64), day.timedItems[0])
        XCTAssertTrue(scale.move(lunch, toY: scale.y(12 * 60 + 13)).isUnchanged)
        let later = scale.move(lunch, toY: scale.y(13 * 60 + 20))
        XCTAssertEqual([later.start, later.end, later.minutes, later.lengthDelta], [795, 855, 65, 0])
        XCTAssertEqual(later.label(DeviceLocale()), "13:15–14:15")
        XCTAssertEqual(later.label(DeviceLocale(hour12: true, weekStart: .monday)), "1:15 PM–2:15 PM")
        XCTAssertEqual(scale.move(lunch, toY: 0).start, 6 * 60)
        XCTAssertEqual(scale.move(lunch, toY: 5000).label(DeviceLocale()), "23:45–00:45")
        XCTAssertEqual(scale.resize(lunch, toY: scale.y(14 * 60 + 2)).lengthDelta, 50)
        XCTAssertEqual(scale.resize(lunch, toY: 0).end, 12 * 60 + 25)
        XCTAssertEqual(try engine.adjusted(lunch.item.timeMode, tz: la.identifier, minutes: 65, lengthDeltaMin: -30),
                       .fixedUtc(startUtc: "2026-12-12T21:15:00Z", endUtc: "2026-12-12T21:45:00Z"))
    }

    func testOpeningAnOccurrenceAndSavingItUnchangedAsksNothing() {
        var base = event("Standup", "2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z")
        (base.rrule, base.recurrenceMasterId, base.originalStartUtc) = ("FREQ=DAILY", "s", "2026-12-12T17:00:00Z")
        var draft = ItemDraft(item: base, isNew: false, viewZone: la)
        XCTAssertEqual(SeriesScope.choices(from: draft.original, to: draft.build()), [])
        draft.item.isCompleted = true
        XCTAssertEqual(SeriesScope.choices(from: draft.original, to: draft.build()), [.one])
        draft.item.title = "Sync"
        XCTAssertEqual(SeriesScope.choices(from: draft.original, to: draft.build()), [.one, .following, .all])
        draft.item.rrule = nil
        XCTAssertEqual(SeriesScope.choices(from: draft.original, to: draft.build()), [.following])
    }

    func testDraftRoundTripsAndKeepsClockTimeWhenSwitching() {
        let modes: [TimeMode] = [
            .fixedUtc(startUtc: "2026-12-12T17:00:00Z", endUtc: "2026-12-12T18:00:00Z"),
            // 02:30 does not exist in Los Angeles on this day; floating time must survive anyway.
            .floatingLocal(startLocal: "2027-03-14T02:30:00", endLocal: "2027-03-14T03:30:00", originTz: "Asia/Tokyo"),
            .allDay(startDate: "2026-12-12", endDate: "2026-12-14"),
            .unscheduled,
        ]
        for mode in modes {
            let item = CalendarItem(id: "x", title: "x", timeMode: mode)
            XCTAssertEqual(ItemDraft(item: item, isNew: false, viewZone: la).build().timeMode, mode)
        }
        var draft = ItemDraft(item: event("x", "2026-12-12T17:00:00Z", "2026-12-12T18:00:00Z"), isNew: false, viewZone: la)
        draft.setWhen(.floating)
        XCTAssertEqual(draft.build().timeMode, .floatingLocal(startLocal: "2026-12-12T09:00:00", endLocal: "2026-12-12T10:00:00", originTz: la.identifier))
        draft.setWhen(.fixed)
        XCTAssertEqual(draft.build().timeMode, .fixedUtc(startUtc: "2026-12-12T17:00:00Z", endUtc: "2026-12-12T18:00:00Z"))
    }

    func testMovingTheStartKeepsTheLengthAndRepeatsGetAHomeZone() {
        var draft = ItemDraft(item: event("x", "2026-12-12T17:00:00Z", "2026-12-12T18:30:00Z"), isNew: true, viewZone: tokyo)
        draft.start = draft.start.addingTimeInterval(7200)
        draft.item.rrule = "FREQ=WEEKLY"
        XCTAssertEqual(draft.build().timeMode, .fixedUtc(startUtc: "2026-12-12T19:00:00Z", endUtc: "2026-12-12T20:30:00Z"))
        XCTAssertEqual(draft.build().originTz, "Asia/Tokyo")
        draft.item.title = "  "
        XCTAssertNotNil(draft.problem)
    }

    func testCivilDates() {
        XCTAssertEqual(CivilTime.weekStart("2026-12-13", startingOn: .monday), "2026-12-07")
        XCTAssertEqual(CivilTime.weekStart("2026-12-07", startingOn: .monday), "2026-12-07")
        XCTAssertEqual(CivilTime.weekStart("2026-12-13", startingOn: .sunday), "2026-12-13")
        XCTAssertEqual(CivilTime.weekStart("2026-12-12", startingOn: .saturday), "2026-12-12")
        XCTAssertEqual(CivilTime.weekStart("2026-12-11", startingOn: .saturday), "2026-12-05")
        XCTAssertEqual(CivilTime.addDays("2026-12-31", 1), "2027-01-01")
        XCTAssertEqual(CivilTime.days(from: "2026-03-01", to: "2026-04-01"), 31)
    }

    func testQuickAddShowsTheNewItemsDay() {
        var item = CalendarItem(id: "x", title: "Late call", timeMode: .fixedUtc(startUtc: "2026-12-12T17:00:00Z", endUtc: "2026-12-12T18:00:00Z"))
        XCTAssertEqual(item.firstDay(in: TimeZone(identifier: "America/Los_Angeles")!), "2026-12-12")
        XCTAssertEqual(item.firstDay(in: TimeZone(identifier: "Asia/Tokyo")!), "2026-12-13")
        item.timeMode = .unscheduled
        XCTAssertNil(item.firstDay(in: .gmt))
    }

    /// A missing font file would silently turn the whole app into Helvetica.
    func testBrandFontsAreBundled() {
        XCTAssertTrue(UIFont.familyNames.contains("Outfit"))
        XCTAssertEqual(UIFont.outfit(600, 17).familyName, "Outfit")
        let width = { (weight: Int) in ("Settings" as NSString).size(withAttributes: [.font: UIFont.outfit(weight, 17)]).width }
        XCTAssertGreaterThan(width(600), width(100), "the weight has no effect")
        XCTAssertTrue(UIFont.familyNames.contains("Cormorant Garamond"))
    }
}
