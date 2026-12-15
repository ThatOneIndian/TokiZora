import EventKit
import TokizoraCoreKit
import XCTest
@testable import Tokizora

@MainActor
final class TravelAndDeviceTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }

    override func setUp() async throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        let settings = AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        settings.fixedZone = "UTC"
        return CalendarStore(settings: settings, file: file, locale: { DeviceLocale() })
    }

    private func tomorrow(_ id: String, hour: Int, in store: CalendarStore) -> CalendarItem {
        let day = CivilTime.addDays(store.today, 1)
        return CalendarItem(id: id, title: id, timeMode: .fixedUtc(startUtc: "\(day)T\(hour):00:00Z", endUtc: "\(day)T\(hour + 1):00:00Z"))
    }

    func testMonthsAreWholeWeeks() {
        XCTAssertEqual(CivilTime.month("2026-12-31", adding: 2), "2027-02-01")
        let store = store()
        func grid(_ month: String) -> String? {
            store.month(month).map { "\($0.days.first!.date) \($0.days.last!.date) \($0.days.count)" }
        }
        XCTAssertEqual(grid("2026-12"), "2026-11-30 2027-01-03 35")
        // February 2027 fits in four weeks exactly, August 2026 needs six.
        XCTAssertEqual(grid("2027-02"), "2027-02-01 2027-02-28 28")
        XCTAssertTrue(grid("2026-08")?.hasSuffix(" 42") == true)
    }

    func testTravelIsWorkedOutOnSaveAndSharesTheUndoStep() throws {
        let store = store()
        var settings = TravelSettings()
        settings.enabled = true
        settings.homeAddress = "Home"
        XCTAssertTrue(store.setTravel(settings))
        var lunch = tomorrow("Lunch", hour: 12, in: store)
        lunch.location = "Office"
        var draft = ItemDraft(item: lunch, isNew: true, viewZone: store.settings.viewZone)
        draft.travel = TravelPlan(mode: .walking)
        XCTAssertTrue(store.save(draft.build(), travel: draft.travelChange))
        func shown() -> TimedItem? { store.range(from: CivilTime.addDays(store.today, 1), to: CivilTime.addDays(store.today, 1))?.days[0].timedItems.first }
        // The same minutes as demo_minutes_match_the_web in the core.
        XCTAssertEqual(shown()?.travelAuto?.minutes, 68)
        XCTAssertEqual(shown()?.travelWing?.durationMin, 68)

        let again = store.draft(try XCTUnwrap(shown()).item)
        XCTAssertEqual(again.travel?.estimate?.originLabel, "From home")
        XCTAssertNil(again.travelChange)
        var byBike = again
        byBike.travel?.mode = .cycling
        byBike.travel?.origin = .custom("  ")
        XCTAssertEqual(byBike.travelChange?.plan, TravelPlan(mode: .cycling))
        XCTAssertEqual(self.store().travel.plans["Lunch"]?.estimate?.minutes, 68)

        store.undo()
        XCTAssertNil(shown())
        XCTAssertEqual(store.travel.plans, [:])
    }

    func testAnEventWithoutAStartingPlaceIsNamed() {
        let store = store()
        var settings = TravelSettings()
        settings.enabled = true
        store.setTravel(settings)
        var lunch = tomorrow("Lunch", hour: 12, in: store)
        lunch.location = "Office"
        store.save(lunch, travel: .init(itemId: "Lunch", plan: TravelPlan(mode: .driving)))
        XCTAssertEqual(store.noOrigin, ["Lunch"])
    }

    func testDeviceEventsShowButAreNotSaved() throws {
        let store = store()
        store.save(tomorrow("Mine", hour: 10, in: store))
        var content = DeviceContent()
        content.calendars = [Layer(id: "device:work", name: "Work", colorHex: "#123456")]
        var dentist = tomorrow("device:dentist@1", hour: 14, in: store)
        dentist.calendarId = "device:work"
        content.events = [dentist]
        store.setDevice(content)
        let day = CivilTime.addDays(store.today, 1)
        XCTAssertEqual(store.range(from: day, to: day)?.days[0].timedItems.map(\.readOnly), [false, true])
        XCTAssertEqual(store.calendars.map(\.id), ["local"])
        store.save(tomorrow("Later", hour: 18, in: store))
        XCTAssertFalse(try String(contentsOf: file.url, encoding: .utf8).contains("device:"))

        let widget = WidgetData(snapshot: try XCTUnwrap(file.read()), appearance: "yozora", fixedZone: "UTC", device: content)
        XCTAssertEqual(try widget.engine().range(day, day, tz: "UTC").days[0].timedItems.count, 3)
    }

    func testReadingEventsOfThePhonesCalendar() {
        let zone = TimeZone(identifier: "America/Los_Angeles")!
        let events = EKEventStore()
        func event(_ start: String, _ end: String, zone eventZone: TimeZone? = nil, allDay: Bool = false) -> CalendarItem? {
            let event = EKEvent(eventStore: events)
            event.title = "Dentist"
            event.location = "Main St"
            event.timeZone = eventZone
            event.isAllDay = allDay
            // EventKit moves all-day events to the phone's own days, whatever zone the test runs in.
            event.startDate = CivilTime.parseLocal(start, in: allDay ? .current : zone)
            event.endDate = CivilTime.parseLocal(end, in: allDay ? .current : zone)
            return DeviceCalendars.item(event, zone: zone)
        }
        let fixed = event("2026-12-12T09:00:00", "2026-12-12T10:00:00", zone: zone)
        XCTAssertEqual(fixed?.timeMode, .fixedUtc(startUtc: "2026-12-12T17:00:00Z", endUtc: "2026-12-12T18:00:00Z"))
        XCTAssertEqual(fixed?.location, "Main St")
        XCTAssertEqual(fixed?.isFromDevice, true)
        XCTAssertEqual(event("2026-12-12T09:00:00", "2026-12-12T10:00:00")?.timeMode,
                       .floatingLocal(startLocal: "2026-12-12T09:00:00", endLocal: "2026-12-12T10:00:00", originTz: nil))
        XCTAssertEqual(event("2026-12-12T00:00:00", "2026-12-13T23:59:59", allDay: true)?.timeMode, .allDay(startDate: "2026-12-12", endDate: "2026-12-13"))
        XCTAssertEqual(event("2026-12-12T00:00:00", "2026-12-12T00:00:00", allDay: true)?.timeMode, .allDay(startDate: "2026-12-12", endDate: "2026-12-12"))
    }
}
