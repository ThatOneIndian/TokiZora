import TokizoraCoreKit
import XCTest
@testable import Tokizora

/// First day of the week and 12/24-hour clock: every place that shows either one agrees.
@MainActor
final class WeekAndClockTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var file: SnapshotFile { SnapshotFile(url: folder.appending(path: "tokizora.json")) }
    /// What the phone says; tests change it between calls, as Settings would.
    private var phone = DeviceLocale()
    override func setUp() async throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func store() -> CalendarStore {
        let settings = AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!)
        settings.fixedZone = "America/Los_Angeles"
        return CalendarStore(settings: settings, file: file, locale: { [unowned self] in phone })
    }

    /// Thursday 2026-12-10, 08:00 in Los Angeles.
    private var thursday: Date { CivilTime.parseLocal("2026-12-10T08:00:00", in: TimeZone(identifier: "America/Los_Angeles")!)! }

    func testTheMonthTheWeekStripTheWidgetAndNextWeekAllStartOnTheSameDay() throws {
        let la = TimeZone(identifier: "America/Los_Angeles")!
        // Where December 2026 begins, the week of Thursday the 10th, and where "next week" goes.
        let cases: [(WeekStart, first: String, thisWeek: String, next: String, header: String)] = [
            (.monday, "2026-11-30", "2026-12-07", "2026-12-14", "Mon Tue Wed Thu Fri Sat Sun"),
            (.sunday, "2026-11-29", "2026-12-06", "2026-12-13", "Sun Mon Tue Wed Thu Fri Sat"),
            (.saturday, "2026-11-28", "2026-12-05", "2026-12-12", "Sat Sun Mon Tue Wed Thu Fri"),
        ]
        for (start, first, thisWeek, next, header) in cases {
            for viaPhone in [true, false] {
                let store = store()
                XCTAssertTrue(store.save(CalendarItem(id: "x", kind: .task, title: "x")))
                if viaPhone { phone.weekStart = start; store.refreshLocale() } else { phone.weekStart = .monday; XCTAssertTrue(store.setWeekStart(start)) }
                XCTAssertEqual(store.weekStart, start)
                let days = try XCTUnwrap(store.month("2026-12")).days
                let name = "\(start) \(viaPhone ? "from the phone" : "chosen")"
                XCTAssertEqual(days.first?.date, first, name)
                XCTAssertEqual(days.count, 35, name)
                XCTAssertEqual(days.prefix(7).map { CivilTime.title($0.date, "EEE") }.joined(separator: " "), header, name)
                // The week strip of the Day screen is the row of the month that holds the day.
                XCTAssertEqual(CivilTime.weekStart("2026-12-10", startingOn: store.weekStart), thisWeek, name)
                let rows = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<$0 + 7]) }
                XCTAssertEqual(rows.first { $0.contains { $0.date == "2026-12-10" } }?.first?.date, thisWeek, name)
                XCTAssertEqual(store.parse("Pottery next week", now: thursday)?.draft.firstDay(in: la), next, name)

                // The widget is another process with its own engine from the saved copy.
                let data = WidgetData(snapshot: try XCTUnwrap(file.read()), appearance: "yozora", fixedZone: la.identifier, device: nil)
                let weeks = monthWeeks(try data.engine(locale: DeviceLocale(hour12: false, weekStart: viaPhone ? start : .monday)), today: "2026-12-10", zone: la)
                XCTAssertEqual(weeks.first?.first?.date, first, name)
                XCTAssertEqual(weeks.count, 5, name)
                try FileManager.default.removeItem(at: file.url)
            }
        }
    }

    func testTheChoiceInSettingsBeatsThePhoneAndSurvivesUndoAndARelaunch() throws {
        phone.weekStart = .sunday
        let first = store()
        XCTAssertEqual(first.month("2026-12")?.days.first?.date, "2026-11-29")
        XCTAssertTrue(first.setWeekStart(.saturday))
        XCTAssertNil(first.toast, "the picker shows what happened")
        XCTAssertTrue(first.canUndo, "it is an ordinary command")
        XCTAssertEqual(first.month("2026-12")?.days.first?.date, "2026-11-28")
        XCTAssertEqual(store().weekStart, .saturday)

        first.undo()
        XCTAssertEqual(first.weekStart, .sunday)
        XCTAssertNil(first.preferences.weekStart)
        XCTAssertTrue(first.setWeekStart(.monday))
        XCTAssertTrue(first.setWeekStart(nil))
        XCTAssertEqual(first.month("2026-12")?.days.first?.date, "2026-11-29", "as on this device")
    }

    func testChangingTheWeekStartKeepsEveryOtherPreference() throws {
        try file.write("""
        {"version":1,"items":[],"preferences":{"syncLocalOnlyItems":true,"defaultRecurrenceTzMode":"followCurrent","holidays":["us"]}}
        """)
        let store = store()
        XCTAssertEqual(store.preferences.holidays, ["us"])
        XCTAssertTrue(store.setWeekStart(.sunday))
        XCTAssertEqual(store.preferences.syncLocalOnlyItems, true)
        XCTAssertEqual(store.preferences.defaultRecurrenceTzMode, "followCurrent")
        XCTAssertEqual(store.preferences.holidays, ["us"])
        XCTAssertEqual(self.store().preferences, store.preferences)
    }

    func testLabelsFollowTheClockEvenForAnEngineMadeLater() throws {
        var item = CalendarItem(id: "dentist", title: "Dentist", timeMode: .floatingLocal(startLocal: "2026-12-10T14:30:00", endLocal: "2026-12-10T15:00:00", originTz: nil))
        item.calendarId = "local"
        func label(_ store: CalendarStore) -> String? {
            store.day("2026-12-10", hourHeight: 64, seamHeight: 36)?.timedItems.first.map { "\($0.startLabel)–\($0.endLabel)" }
        }
        let first = store()
        XCTAssertTrue(first.save(item))
        XCTAssertEqual(label(first), "14:30–15:00")

        // The switch is flipped while the app is open: nothing to restart.
        let before = first.revision
        phone.hour12 = true
        first.refreshLocale()
        XCTAssertGreaterThan(first.revision, before)
        XCTAssertEqual(label(first), "2:30 PM–3:00 PM")
        let steady = first.revision
        first.refreshLocale()
        XCTAssertEqual(first.revision, steady, "an unchanged phone changes nothing")

        // A calendar opened afterwards, or put in place by a restore, is told before it is read.
        XCTAssertEqual(label(store()), "2:30 PM–3:00 PM")
        let agenda = Agenda(days: try XCTUnwrap(first.range(from: "2026-12-10", to: "2026-12-10")).days, today: "2026-12-10", minute: 0)
        XCTAssertEqual(agenda.lines.map(\.time), ["2:30 PM"])
    }

    func testTheClockWritesBothStylesAndKeepsMachineTextTwentyFourHour() {
        let twentyFour = DeviceLocale(hour12: false, weekStart: .monday)
        let twelve = DeviceLocale(hour12: true, weekStart: .monday)
        for (minute, plain, long) in [(0, "00:00", "12:00 AM"), (9 * 60 + 5, "09:05", "9:05 AM"), (12 * 60, "12:00", "12:00 PM"),
                                       (12 * 60 + 30, "12:30", "12:30 PM"), (14 * 60 + 30, "14:30", "2:30 PM"), (23 * 60 + 59, "23:59", "11:59 PM"), (1440, "24:00", "12:00 AM")] {
            XCTAssertEqual(twentyFour.clock(minute: minute), plain)
            XCTAssertEqual(twelve.clock(minute: minute), long)
        }
        XCTAssertEqual([0, 9, 12, 14, 23].map(twelve.gutter), ["12 AM", "9 AM", "12 PM", "2 PM", "11 PM"])
        XCTAssertEqual([0, 9, 14].map(twentyFour.gutter), ["00:00", "09:00", "14:00"])
        XCTAssertEqual([9, 18].map(twelve.compact), ["9 AM", "6 PM"])
        XCTAssertEqual([9, 18].map(twentyFour.compact), ["09", "18"])
        // The time of an instant is written in the zone asked for, in either style.
        let instant = CivilTime.parseInstant("2026-12-10T22:30:00Z")!
        XCTAssertEqual(twelve.clock(instant, in: TimeZone(identifier: "Asia/Tokyo")!), "7:30 AM")
        XCTAssertEqual(twentyFour.clock(instant, in: TimeZone(identifier: "America/New_York")!), "17:30")
        // The text the engine reads never changes with the clock.
        XCTAssertEqual(CivilTime.hhmm(minute: 14 * 60 + 30), "14:30")
    }

    func testThePhonesHourCycleAndFirstWeekdayAreRead() {
        let none = UserDefaults(suiteName: UUID().uuidString)!
        var sunday = Calendar(identifier: .gregorian)
        sunday.firstWeekday = 1
        var monday = Calendar(identifier: .gregorian)
        monday.firstWeekday = 2
        // The hour template follows the phone's own switch, so only the weekday is certain here.
        XCTAssertEqual(DeviceLocale.make(locale: Locale(identifier: "en_US"), calendar: sunday, defaults: none).weekStart, .sunday)
        XCTAssertEqual(DeviceLocale.make(locale: Locale(identifier: "en_GB"), calendar: monday, defaults: none).weekStart, .monday)
        // The two flags the 24-Hour Time switch writes win over the region, in either direction.
        let flags = UserDefaults(suiteName: UUID().uuidString)!
        flags.set(true, forKey: "AppleICUForce24HourTime")
        XCTAssertEqual(DeviceLocale.make(locale: Locale(identifier: "en_US"), calendar: sunday, defaults: flags).hour12, false)
        flags.set(false, forKey: "AppleICUForce24HourTime") // Not removed: a missing key falls through to the simulator's own
        flags.set("YES", forKey: "AppleICUForce12HourTime")
        XCTAssertEqual(DeviceLocale.make(locale: Locale(identifier: "en_GB"), calendar: monday, defaults: flags).hour12, true)
        XCTAssertEqual([1, 2, 7, 3, 4, 5, 6].map(DeviceLocale.weekStart(firstWeekday:)), [.sunday, .monday, .saturday, .monday, .monday, .monday, .monday])
    }
}
