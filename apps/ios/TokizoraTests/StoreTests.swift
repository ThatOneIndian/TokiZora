import UserNotifications
import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class StoreTests: XCTestCase {
    private var folder: URL!
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }

    override func setUp() async throws {
        folder = .temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: file, locale: { DeviceLocale() })
    }

    func testChangesSurviveARelaunchAndUndoIsSavedToo() {
        let first = store()
        XCTAssertTrue(first.save(CalendarItem(id: "a", kind: .task, title: "Book tickets")))
        XCTAssertTrue(first.save(CalendarItem(id: "b", kind: .task, title: "Pack")))
        first.undo()
        XCTAssertEqual(first.toast?.action, .redo)
        XCTAssertEqual(store().unscheduled.map(\.title), ["Book tickets"])
    }

    func testADamagedCalendarIsKeptAside() throws {
        try file.write("{ not a calendar")
        let store = store()
        XCTAssertTrue(store.isReady)
        XCTAssertEqual(store.toast?.isError, true)
        XCTAssertTrue(store.save(CalendarItem(id: "a", kind: .task, title: "New")))
        let kept = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.contains("damaged") }
        XCTAssertEqual(kept.count, 1)
        XCTAssertEqual(try String(contentsOf: folder.appending(path: kept[0]), encoding: .utf8), "{ not a calendar")
    }

    func testAnUnreadableCalendarIsNeverOverwritten() throws {
        // A folder in the file's place: it exists but cannot be read, like a locked phone.
        try FileManager.default.createDirectory(at: file.url, withIntermediateDirectories: true)
        let store = store()
        XCTAssertFalse(store.isReady)
        XCTAssertFalse(store.save(CalendarItem(id: "a", title: "x")))
        try FileManager.default.removeItem(at: file.url)
        store.load()
        XCTAssertTrue(store.isReady)
    }

    func testRejectedChangesExplainThemselves() {
        let store = store()
        XCTAssertFalse(store.removeSeries(of: CalendarItem(id: "ghost")))
        XCTAssertEqual(store.toast?.text, "That item no longer exists.")
    }

    func testChangingAndEndingASeriesFromOneOccurrenceOn() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        var series = CalendarItem(id: "s", title: "Standup", timeMode: .fixedUtc(startUtc: "2026-12-07T09:00:00Z", endUtc: "2026-12-07T10:00:00Z"))
        (series.rrule, series.originTz) = ("FREQ=DAILY", "UTC")
        XCTAssertTrue(store.save(series))
        func shown() -> [String] {
            store.range(from: "2026-12-07", to: "2026-12-10")!.days.flatMap(\.timedItems).map { "\($0.date.suffix(2)) \($0.startLabel) \($0.item.title)" }
        }
        func on(_ day: String) -> CalendarItem { store.range(from: day, to: day)!.days[0].timedItems[0].item }

        let draft = store.draft(on("2026-12-09"))
        XCTAssertEqual(draft.item.rrule, "FREQ=DAILY")
        let later = try XCTUnwrap(store.adjusted(draft.item, minutes: 60, lengthDeltaMin: 0))
        XCTAssertTrue(store.save(later, from: draft.original, scope: .following))
        XCTAssertEqual(shown(), ["07 09:00 Standup", "08 09:00 Standup", "09 10:00 Standup", "10 10:00 Standup"])

        XCTAssertTrue(store.removeFollowing(on("2026-12-10")))
        XCTAssertEqual(shown().count, 3)
        store.undo()
        XCTAssertEqual(shown().count, 4)
        XCTAssertEqual(Set(store.search("stand").map(\.isRepeating)), [true])
        XCTAssertEqual(store.search(" "), [])
    }

    func testExportedFilesComeBackAsTheirOwnCalendar() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        var series = CalendarItem(id: "s", title: "Tea, with Mei", timeMode: .floatingLocal(startLocal: "2026-12-07T09:00:00", endLocal: "2026-12-07T10:00:00", originTz: nil))
        series.rrule = "FREQ=DAILY"
        XCTAssertTrue(store.save(series))
        XCTAssertTrue(store.save(CalendarItem(id: "t", title: "Pack")))
        let all = try XCTUnwrap(store.exportFile())
        let copy = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).ics")
        try FileManager.default.copyItem(at: all, to: copy)
        XCTAssertEqual(store.exportFile(item: "s")?.lastPathComponent, "Tea-with-Mei.ics")

        XCTAssertTrue(store.importFile(copy))
        XCTAssertEqual(store.toast?.text, "Added “Tokizora”.")
        XCTAssertEqual(store.calendars.map(\.layer.displayName), ["Personal", "Tokizora"])
        XCTAssertEqual(store.calendars.map(\.count), [2, 2])
        func shown() -> Int { store.day("2026-12-09", hourHeight: 60, seamHeight: 40)?.timedItems.count ?? -1 }
        XCTAssertEqual(shown(), 1, "the same event in two calendars is shown once")
        let imported = store.calendars[1].layer
        XCTAssertTrue(store.setShown(imported, false))
        XCTAssertEqual(shown(), 1)
        XCTAssertTrue(store.removeCalendar(imported))
        XCTAssertEqual(store.calendars.count, 1)
        store.undo()
        XCTAssertEqual(store.calendars[1].count, 2)

        XCTAssertTrue(store.importFile(copy))
        XCTAssertEqual(store.toast?.text, "Nothing new in “Tokizora”.")
        XCTAssertFalse(store.importIcs("hello"))
        XCTAssertEqual(store.toast?.text, "That isn’t a calendar (.ics) file.")
    }

    func testCalendarsCanBeMadeRenamedAndFilled() throws {
        let store = store()
        XCTAssertTrue(store.saveCalendar(nil, name: " Japan Trip ", color: "#E684A7"))
        let trip = try XCTUnwrap(store.calendars.first { $0.layer.name == "Japan Trip" }?.layer)
        XCTAssertNotNil(store.nameProblem("japan trip", for: nil))
        XCTAssertNil(store.nameProblem("Japan Trip", for: trip))

        XCTAssertTrue(store.save(CalendarItem(id: "t", title: "Pack")))
        var draft = store.draft(try XCTUnwrap(store.stored("t")))
        XCTAssertEqual(store.choices(for: draft).map(\.displayName), ["Personal", "Japan Trip"])
        draft.item.calendarId = trip.id
        XCTAssertTrue(store.save(draft.build()))
        XCTAssertEqual(store.calendars.first { $0.id == trip.id }?.count, 1)

        XCTAssertTrue(store.saveCalendar(trip, name: "Kyoto", color: nil))
        XCTAssertEqual(store.layerColors, [:])
        store.undo()
        XCTAssertEqual(store.layerColors, [trip.id: "#E684A7"])

        var series = CalendarItem(id: "s", title: "Tea", timeMode: .allDay(startDate: "2026-12-07", endDate: "2026-12-07"))
        series.rrule = "FREQ=DAILY"
        XCTAssertTrue(store.save(series))
        XCTAssertEqual(store.choices(for: store.draft(series)), [])
    }

    func testOpenTimesMissWhatIsOnTheCalendar() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        let tomorrow = CivilTime.addDays(CivilTime.day(.now, in: CivilTime.utc), 1)
        var options = FindTimeOptions()
        (options.weekdaysOnly, options.days, options.otherTz, options.buffers.travelMin) = (false, 2, "Asia/Kolkata", 30)
        XCTAssertTrue(store.save(CalendarItem(id: "a", title: "Workshop", timeMode: .fixedUtc(startUtc: "\(tomorrow)T04:00:00Z", endUtc: "\(tomorrow)T10:00:00Z"))))
        let first = try XCTUnwrap(store.findTime(options).first { $0.date == tomorrow })
        XCTAssertEqual(first.startLabel, "10:30")
        XCTAssertEqual(first.other?.startLabel, "16:00")
        let lines = try XCTUnwrap(store.text(for: [first], with: options.otherTz)).split(separator: "\n")
        XCTAssertEqual(lines.count, 1)
        XCTAssertTrue(lines[0].contains("10:30") && lines[0].contains("16:00"), "both clocks are in \(lines[0])")
        XCTAssertTrue(store.save(CalendarItem(id: "b", title: "More", timeMode: .fixedUtc(startUtc: "\(tomorrow)T10:00:00Z", endUtc: "\(tomorrow)T20:00:00Z"))))
        XCTAssertFalse(store.findTime(options).contains { $0.date == tomorrow })
    }

    func testALateAlertMovesItsEventAndTheRestOfThatDay() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        func add(_ id: String, _ start: String, _ end: String) {
            var item = CalendarItem(id: id, title: id, timeMode: .fixedUtc(startUtc: start, endUtc: end))
            item.isFlexible = true
            XCTAssertTrue(store.save(item))
        }
        add("earlier", "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z")
        add("call", "2026-12-12T13:00:00Z", "2026-12-12T14:00:00Z")
        add("gym", "2026-12-12T18:00:00Z", "2026-12-12T19:00:00Z")
        add("night", "2026-12-13T00:05:00Z", "2026-12-13T01:00:00Z")
        func at(_ text: String) -> Date { CivilTime.parseInstant(text)! }
        func start(_ id: String) -> String? {
            guard case let .fixedUtc(start, _)? = store.stored(id)?.timeMode else { return nil }
            return start
        }
        // Answered five minutes after the call began: the call still moves.
        XCTAssertEqual(store.runLate(for: at("2026-12-12T13:00:00Z"), by: 15, now: at("2026-12-12T13:05:00Z"))?.moved.count, 2)
        XCTAssertEqual(store.toast?.action, .undo)
        XCTAssertTrue(store.toast?.text.hasPrefix("Moved 2") == true, store.toast?.text ?? "")
        XCTAssertEqual(["earlier", "call", "gym"].map(start), ["2026-12-12T09:00:00Z", "2026-12-12T13:15:00Z", "2026-12-12T18:15:00Z"])
        store.undo()
        XCTAssertEqual(start("call"), "2026-12-12T13:00:00Z")
        // The evening before: only the next day moves.
        XCTAssertEqual(store.runLate(for: at("2026-12-13T00:05:00Z"), by: 30, now: at("2026-12-12T23:55:00Z"))?.moved.count, 1)
        XCTAssertEqual(start("night"), "2026-12-13T00:35:00Z")
        XCTAssertEqual(Alerts.lateMinutes("late-15"), 15)
        XCTAssertNil(Alerts.lateMinutes(UNNotificationDefaultActionIdentifier))
    }

    func testATripOpensAsAPlanByDay() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        var trip = CalendarItem(id: "trip", title: "Kyoto", timeMode: .allDay(startDate: "2030-04-01", endDate: "2030-04-03"))
        trip.kind = .context
        XCTAssertTrue(store.save(trip))
        XCTAssertTrue(store.save(CalendarItem(id: "museum", title: "Museum", timeMode: .fixedUtc(startUtc: "2030-04-02T10:00:00Z", endUtc: "2030-04-02T12:00:00Z"))))
        let plan = try XCTUnwrap(store.tripPlan("trip"))
        XCTAssertEqual(plan.days.map(\.entries.count), [0, 1, 0])
        XCTAssertEqual(plan.days[1].entries[0].startLabel, "10:00")
        XCTAssertTrue(plan.summary.hasPrefix("3 days · starts in ") && plan.summary.hasSuffix(" · 2 days still open"), plan.summary)
        XCTAssertTrue(trip.isTrip)
        XCTAssertFalse(CalendarItem(id: "x", title: "", timeMode: trip.timeMode).isTrip)
        store.remove(trip)
        XCTAssertNil(store.tripPlan("trip"))
    }

    func testADuplicateIsANewItemWithoutTheRepeat() throws {
        let store = store()
        store.settings.fixedZone = "UTC"
        var gym = CalendarItem(id: "gym", title: "Gym", timeMode: .fixedUtc(startUtc: "2030-04-02T10:00:00Z", endUtc: "2030-04-02T11:00:00Z"))
        gym.rrule = "FREQ=DAILY"
        XCTAssertTrue(store.save(gym))
        let copy = try XCTUnwrap(store.duplicate(gym))
        XCTAssertTrue(copy.isNew)
        XCTAssertNotEqual(copy.item.id, "gym")
        XCTAssertTrue(store.save(copy.build()))
        let saved = try XCTUnwrap(store.stored(copy.item.id))
        XCTAssertEqual(saved.timeMode, gym.timeMode)
        XCTAssertNil(saved.rrule)
        XCTAssertEqual(store.stored("gym")?.rrule, "FREQ=DAILY")
    }
}
