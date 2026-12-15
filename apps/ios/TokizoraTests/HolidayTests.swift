import TokizoraCoreKit
import XCTest
@testable import Tokizora

/// Holidays are the engine's, shown like the phone's calendars: never ours to change.
@MainActor
final class HolidayTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }

    override func setUp() async throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        let settings = AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        settings.fixedZone = "Asia/Tokyo"
        return CalendarStore(settings: settings, file: file, locale: { DeviceLocale() })
    }

    private func allDay(_ store: CalendarStore, _ day: String) -> [CalendarItem] { store.range(from: day, to: day)?.days[0].allDayItems ?? [] }

    func testSwitchingACalendarOnAndOffIsOneUndoableStepAndSurvivesARestart() throws {
        let first = store()
        XCTAssertEqual(first.holidayCalendars.map(\.name), ["Holidays · Japan", "Holidays · United States"])
        XCTAssertEqual(first.holidayCalendars.map(\.isOn), [false, false])
        XCTAssertEqual(allDay(first, "2026-09-22").count, 0)

        let japan = first.holidayCalendars[0]
        XCTAssertTrue(first.setHoliday(japan, true))
        XCTAssertEqual(first.toast?.text, "Showing “Holidays · Japan”.")
        XCTAssertEqual(first.toast?.action, .undo)
        XCTAssertEqual(allDay(first, "2026-09-22").map(\.title), ["Citizens' Holiday"])
        XCTAssertEqual(allDay(first, "2026-09-23").map(\.title), ["Autumnal Equinox Day"])
        XCTAssertEqual(first.holidayCalendars.map(\.isOn), [true, false])
        XCTAssertEqual(store().holidayCalendars.map(\.isOn), [true, false], "kept with the calendar")

        first.undo()
        XCTAssertEqual(first.holidayCalendars.map(\.isOn), [false, false])
        XCTAssertEqual(allDay(first, "2026-09-22").count, 0)
        first.redo()
        XCTAssertTrue(first.setHoliday(first.holidayCalendars[1], true))
        XCTAssertEqual(first.preferences.holidays, ["jp", "us"])
        XCTAssertTrue(first.setHoliday(first.holidayCalendars[0], false))
        XCTAssertEqual(first.preferences.holidays, ["us"])
        XCTAssertEqual(first.toast?.text, "Hid “Holidays · Japan”.")
    }

    func testBothNamesAndADayWithOwnAllDayItems() {
        let store = store()
        store.setHoliday(store.holidayCalendars[0], true)
        store.save(CalendarItem(id: "trip-day", title: "Anniversary", timeMode: .allDay(startDate: "2026-09-22", endDate: "2026-09-22")))
        let items = allDay(store, "2026-09-22")
        XCTAssertEqual(Set(items.map(\.title)), ["Anniversary", "Citizens' Holiday"])
        let holiday = items.first { $0.isHoliday }
        XCTAssertEqual(holiday?.title, "Citizens' Holiday")
        XCTAssertEqual(holiday?.notes, "国民の休日")
        XCTAssertEqual(holiday?.shownTitle, "Citizens' Holiday", "month pills and widgets show the English title")
        XCTAssertEqual(items.first { !$0.isHoliday }?.notes, "")
        // A day of the month grid carries it too.
        XCTAssertTrue(store.month("2026-09")?.days.contains { $0.date == "2026-09-21" && $0.allDayItems.map(\.title) == ["Respect for the Aged Day"] } == true)
        XCTAssertEqual(store.holiday("holidays:jp:2026-09-22", near: CivilTime.parseLocal("2026-09-22T08:00:00", in: store.settings.viewZone)!)?.title, "Citizens' Holiday")
        XCTAssertNil(store.holiday("local", near: .now))
    }

    func testNothingAHolidayCanBeChangedFromTheApp() throws {
        let store = store()
        store.setHoliday(store.holidayCalendars[0], true)
        let holiday = try XCTUnwrap(allDay(store, "2026-09-22").first)
        XCTAssertTrue(holiday.isShownOnly)
        XCTAssertFalse(CalendarItem(id: "mine").isShownOnly)
        XCTAssertTrue(CalendarItem(id: "device:x@1").isShownOnly)

        var moved = holiday
        moved.title = "Mine now"
        XCTAssertFalse(store.save(moved))
        XCTAssertFalse(store.remove(holiday))
        XCTAssertFalse(store.removeSeries(of: holiday))
        XCTAssertFalse(store.toggleDone(holiday))
        XCTAssertFalse(store.save(holiday, from: holiday, scope: .all))
        XCTAssertEqual(store.toast?.isError, true)
        XCTAssertEqual(allDay(store, "2026-09-22").map(\.title), ["Citizens' Holiday"])
        XCTAssertEqual(store.stored(holiday.id), nil)
        // A copy to edit is the user's own, never a holiday.
        XCTAssertEqual(store.duplicate(holiday)?.item.isHoliday, false)
    }

    func testHolidaysAreNotCountedStoredOrSearchedAsOwnItems() throws {
        let store = store()
        store.save(CalendarItem(id: "a", title: "Lunch", timeMode: .allDay(startDate: "2026-09-22", endDate: "2026-09-22")))
        let before = store.calendars.map(\.count)
        store.setHoliday(store.holidayCalendars[0], true)
        XCTAssertEqual(store.calendars.map(\.count), before)
        XCTAssertEqual(store.calendars.map(\.layer.id).filter { $0.hasPrefix("holidays:") }, [])
        XCTAssertFalse(try XCTUnwrap(file.read()).contains("holidays:jp:"))
        XCTAssertEqual(store.search("Respect").first?.item.title, "Respect for the Aged Day")
        XCTAssertEqual(store.search("敬老").first?.item.notes, "敬老の日")
    }

    func testTheWidgetsHaveThem() throws {
        let store = store()
        store.setHoliday(store.holidayCalendars[0], true)
        store.save(CalendarItem(id: "x", kind: .task, title: "x"))
        let zone = store.settings.viewZone
        let data = WidgetData(snapshot: try XCTUnwrap(file.read()), appearance: "yozora", fixedZone: zone.identifier, device: nil)
        let engine = try data.engine(locale: DeviceLocale())
        let weeks = monthWeeks(engine, today: "2026-09-10", zone: zone)
        XCTAssertEqual(weeks.flatMap { $0 }.flatMap(\.allDayItems).map(\.title), ["Respect for the Aged Day", "Citizens' Holiday", "Autumnal Equinox Day"])
        let agenda = Agenda(days: try engine.range("2026-09-22", "2026-09-23", tz: zone.identifier).days, today: "2026-09-22", minute: 0)
        XCTAssertEqual(agenda.lines.map(\.title), ["Citizens' Holiday", "Autumnal Equinox Day"])
        XCTAssertEqual(agenda.lines.map(\.time), ["All day", "All day"])
        // The line opens the holiday: its id is found again from the tap.
        let tap = try XCTUnwrap(WidgetLink.event(from: WidgetLink.event(agenda.lines[0].id, start: CivilTime.parseLocal("2026-09-22T00:00:00", in: zone)!)))
        XCTAssertEqual(store.holiday(tap.id, near: tap.start)?.title, "Citizens' Holiday")
    }

    func testBothCountriesOnTheFirstOfJanuaryAndNothingToDragOrMove() throws {
        let store = store()
        for calendar in store.holidayCalendars { store.setHoliday(calendar, true) }
        let day = try XCTUnwrap(store.range(from: "2027-01-01", to: "2027-01-01")?.days.first)
        // The same holiday in both countries is shown once and names the other.
        XCTAssertEqual(day.allDayItems.map(\.title), ["New Year's Day"])
        XCTAssertEqual(Set(day.allDayItems.map(\.id) + day.allDayItems[0].copies.map(\.itemId)), ["holidays:jp:2027-01-01", "holidays:us:2027-01-01"])
        // Hold and drag, resize and the cards' accessibility actions exist only for timed items, and a
        // holiday is all-day: it can never be one of them. Running late has nothing to move on its day.
        let days = try XCTUnwrap(store.month("2027-01")).days
        XCTAssertTrue(days.flatMap(\.timedItems).isEmpty)
        let noon = CivilTime.parseLocal("2027-01-01T08:00:00", in: store.settings.viewZone)!
        XCTAssertEqual(store.runLate(for: noon, by: 15)?.moved.count, 0)
        XCTAssertEqual(try XCTUnwrap(store.range(from: "2027-01-01", to: "2027-01-01")).days[0].allDayItems.count, 1)
    }

    func testNothingHolidayLikeIsSavedBackedUpOrExported() throws {
        let store = store()
        store.setHoliday(store.holidayCalendars[0], true)
        store.save(CalendarItem(id: "a", title: "Lunch", timeMode: .allDay(startDate: "2027-01-11", endDate: "2027-01-11")))
        let saved = try XCTUnwrap(file.read())
        let backup = try XCTUnwrap(store.makeBackup()).text
        let ics = try String(contentsOf: try XCTUnwrap(store.exportFile()), encoding: .utf8)
        for text in [saved, backup, ics] {
            XCTAssertFalse(text.contains("holidays:jp:"))
            XCTAssertFalse(text.contains("Coming of Age"))
            XCTAssertFalse(text.contains("成人"))
        }
        XCTAssertTrue(ics.contains("Lunch"))
    }
}
