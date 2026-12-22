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
        "importSource":{"uid":"u","recurrenceId":"r","calendarName":"Cal","importId":"i"},"alertLeadMin":60,"originTz":"Asia/Tokyo","recurrenceTzMode":"followCurrent",
        "countdown":false,"isTentative":true,"isFlexible":false,"isUrgent":true,"bucket":{"span":"week","from":"2026-12-07"},
        "completedAt":"2026-12-12T18:00:00Z","repeatAfterDays":14,"startYear":2001,"tripId":"trip","tripRole":"transit","zones":["America/Los_Angeles","Asia/Tokyo"]}]}
        """
        func fields(_ snapshot: String) throws -> NSDictionary {
            let root = try JSONSerialization.jsonObject(with: Data(snapshot.utf8)) as? [String: Any]
            return try XCTUnwrap((root?["items"] as? [NSDictionary])?.first)
        }
        // What can't go together goes in turn: a rule or days after it is done, a time or a week.
        let bucket = "\"bucket\":{\"span\":\"week\",\"from\":\"2026-12-07\"},"
        let timed = json.replacingOccurrences(of: bucket, with: "")
        let afterDone = json.replacingOccurrences(of: "\"FREQ=DAILY\"", with: "null")
        let undated = afterDone.replacingOccurrences(of: #""timeMode":\{[^}]*\}"#, with: #""timeMode":{"kind":"unscheduled"}"#, options: .regularExpression)
        for (json, count) in [(timed.replacingOccurrences(of: "\"repeatAfterDays\":14,", with: ""), 31),
                              (afterDone.replacingOccurrences(of: bucket, with: ""), 32), (undated, 33)] {
            let engine = try Engine(snapshot: json)
            let before = try fields(engine.snapshot())
            XCTAssertEqual(before.count, count, "CalendarItem gained a field: add it to Models.swift")
            _ = try engine.update(XCTUnwrap(engine.item("a")))
            XCTAssertEqual(try fields(engine.snapshot()), before)
        }
    }

    /// Settings and calendars are written back whole too, and the rest has to pass through untouched.
    func testEverythingElseInASnapshotSurvivesSwiftEdits() throws {
        let json = """
        {"version":1,"items":[{"id":"gone","kind":"event","title":"Old","timeMode":{"kind":"unscheduled"}}],
        "layers":[{"id":"work","name":"Work","colorHex":"#64D2C5","subscription":{"showOnHome":true,"colorOverride":"#E684A7","muted":false,"alertLeadMin":30}}],
        "preferences":{"syncLocalOnlyItems":true,"defaultRecurrenceTzMode":"followCurrent","weekStart":"monday","holidays":["jp"],
        "skyCity":"tokyo","goldenAboveHorizon":true,"showEveryCopy":true},
        "templates":[{"id":"t","name":"gym","title":"Gym","kind":"event","calendarId":"work","time":"fixed","durationMin":60,
        "buffers":{"prepMin":0,"travelMin":10,"recoveryMin":0},"alertLeadMin":15,"isUrgent":true,"checklist":["Shoes"],"location":"Studio","notes":"n","colorHex":"#E684A7"}],
        "dayNotes":[{"id":"n","date":"2026-12-13","text":"Rain"}]}
        """
        func part(_ engine: Engine, _ key: String) throws -> NSObject? {
            (try JSONSerialization.jsonObject(with: Data(engine.snapshot().utf8)) as? [String: Any])?[key] as? NSObject
        }
        let engine = try Engine(snapshot: json)
        _ = try engine.delete("gone")
        let keys = ["layers", "preferences", "templates", "dayNotes", "trash"]
        let before = try keys.map { try XCTUnwrap(part(engine, $0), $0) }

        _ = try engine.setPreferences(engine.preferences())
        let work = try XCTUnwrap(engine.layers().first { $0.id == "work" })
        _ = try engine.saveLayer(work)
        _ = try engine.subscribe("work", work.subscription)
        _ = try engine.saveTemplate(XCTUnwrap(engine.templates().first))
        _ = try engine.saveNote(DayNote(id: "n", date: "2026-12-13", text: "Rain"))
        let again = try Engine(snapshot: engine.snapshot())
        XCTAssertEqual(try keys.map { try XCTUnwrap(part(again, $0), $0) }, before)
        XCTAssertEqual(try again.trash().map(\.title), ["Old"])
    }

    /// Every answer of the newer requests has to fit its Swift type.
    func testTheNewerRequestsAnswer() throws {
        let engine = Engine(), tz = la.identifier
        var trip = CalendarItem(id: "trip", kind: .context, title: "Kyoto", timeMode: .allDay(startDate: "2099-04-01", endDate: "2099-04-04"))
        trip.countdown = true
        _ = try engine.save(trip)
        _ = try engine.save(event("Dinner", "2099-04-02T03:00:00Z", "2099-04-02T05:00:00Z"))
        _ = try engine.save(CalendarItem(id: "todo", kind: .task, title: "Pack"))
        _ = try engine.saveNote(DayNote(id: "n", date: "2099-04-01", text: "Rain"))
        var preferences = try engine.preferences()
        preferences.skyCity = try XCTUnwrap(engine.cities().first { $0.name == "Los Angeles" }).id
        _ = try engine.setPreferences(preferences)

        XCTAssertEqual(try engine.countdowns(tz: tz).map(\.item.id), ["trip"])
        let sky = try engine.sky("2099-04-01", "2099-04-02")
        XCTAssertEqual(sky.count, 2)
        XCTAssertFalse(sky[0].bands.isEmpty)
        XCTAssertEqual(try engine.skyLight("2099-04-01", tz: tz).count, 97)
        _ = try engine.setBucket("todo", .week, tz: tz)
        XCTAssertEqual(try engine.taskBuckets(tz: tz).thisWeek.map(\.id), ["todo"])
        XCTAssertEqual(try engine.lifeLog("rain", tz: tz).upcoming.map(\.note?.id), ["n"])
        XCTAssertEqual(try engine.day("2099-04-01", tz: tz, quiet: .init(collapsed: true, pxPerHour: 64, seamPx: 36)).dayNotes.map(\.text), ["Rain"])
        XCTAssertEqual(try engine.year(2099, tz: tz).bars.map(\.title), ["Kyoto"])
        XCTAssertEqual(try engine.insights("2099-03-30", "2099-04-05", tz: tz).totalMin, 120)
        XCTAssertTrue(try engine.tripText("trip", tz: tz, format: .markdown).text.contains("Kyoto"))
        XCTAssertEqual(try engine.runLate(date: "2099-04-01", afterMinute: 0, deltaMin: 15, tz: tz, preview: true).moved, [])
        XCTAssertEqual(try engine.findEvents(in: "Recital\nMay 3, 2099 at 6pm", nowLocal: "2099-04-01T09:00:00", tz: tz).count, 1)
        let copy = try engine.duplicate(XCTUnwrap(engine.item("Dinner")), to: "2099-04-10", tz: tz)
        XCTAssertNotEqual(copy.id, "Dinner")
        _ = try engine.create([copy])
        _ = try engine.delete(copy.id)
        _ = try engine.restoreFromTrash(XCTUnwrap(engine.trash().first).id)
        XCTAssertNotNil(try engine.item(copy.id))
        _ = try engine.delete(copy.id)
        XCTAssertEqual(try engine.purgeTrash(all: true), 1)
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
        var nextDay = scale.move(lunch, toY: scale.y(12 * 60 + 10))
        nextDay.days = 1
        XCTAssertFalse(nextDay.isUnchanged, "the same time on another day is a move")
        XCTAssertEqual(DayDrag(from: "2026-12-31", landing: nextDay).to, "2027-01-01")
        // Across the change to summer time the clock stays the same.
        XCTAssertEqual(try engine.adjusted(.fixedUtc(startUtc: "2026-03-07T17:00:00Z", endUtc: "2026-03-07T18:00:00Z"), tz: la.identifier, minutes: 0, lengthDeltaMin: 0, days: 1),
                       .fixedUtc(startUtc: "2026-03-08T16:00:00Z", endUtc: "2026-03-08T17:00:00Z"))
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
