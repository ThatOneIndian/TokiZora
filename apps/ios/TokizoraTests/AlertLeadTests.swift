import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class AlertLeadTests: XCTestCase {
    private func work(_ lead: Int?) -> Layer {
        var layer = Layer(id: "work", name: "Work")
        layer.subscription.alertLeadMin = lead
        return layer
    }

    func testTheFirstChoiceSaysWhichNoticeApplies() {
        XCTAssertEqual(AlertLead.inherited(calendar: work(30), settingsLead: 10), "As in Work: 30 min before")
        XCTAssertEqual(AlertLead.inherited(calendar: work(nil), settingsLead: 10), "As in Settings: 10 min before")
        XCTAssertEqual(AlertLead.inherited(calendar: work(nil), settingsLead: 0), "As in Settings: on time")
        XCTAssertEqual(AlertLead.inherited(calendar: nil, settingsLead: 5), "As in Settings: 5 min before")
        XCTAssertEqual(AlertLead.inherited(calendar: work(-1), settingsLead: 5), "As in Work: no alert")
        XCTAssertEqual(AlertLead.inherited(calendar: work(1440), settingsLead: 5), "As in Work: 1 day before")
    }

    func testListChoicesAreWrittenAsBefore() {
        XCTAssertEqual(AlertLead.choices.map(AlertLead.early), ["None", "On time", "5 min early", "15 min early", "30 min early", "1 hour early",
                                                                "2 hours early", "1 day early", "2 days early", "1 week early"])
        XCTAssertEqual(AlertLead.before(90), "1h 30m before")
    }

    func testACalendarsNoticeIsSavedAndReachesTheEngine() throws {
        let store = CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!),
                                  file: SnapshotFile(url: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")), locale: { DeviceLocale() })
        XCTAssertTrue(store.saveCalendar(nil, name: "Work", color: nil, alertLead: 30))
        let layer = try XCTUnwrap(store.calendars.first { $0.layer.name == "Work" }?.layer)
        XCTAssertEqual(layer.subscription.alertLeadMin, 30)
        XCTAssertTrue(store.saveCalendar(layer, name: "Work", color: nil, alertLead: nil))
        XCTAssertNil(store.layer(layer.id)?.subscription.alertLeadMin)
    }

    func testTheCountdownSwitchWritesBackTheDefault() {
        func draft(_ kind: ItemKind, rule: String? = nil) -> ItemDraft {
            var item = CalendarItem(id: "x", kind: kind, title: "x", timeMode: .allDay(startDate: "2026-12-20", endDate: "2026-12-20"))
            item.rrule = rule
            return ItemDraft(item: item, isNew: true, viewZone: .gmt)
        }
        var trip = draft(.context)
        XCTAssertTrue(trip.countsDown)
        trip.countsDown = false
        XCTAssertEqual(trip.item.countdown, false)
        trip.countsDown = true
        XCTAssertNil(trip.item.countdown, "the default is not stored")
        var event = draft(.event)
        XCTAssertFalse(event.countsDown)
        event.countsDown = true
        XCTAssertEqual(event.item.countdown, true)
        event.countsDown = false
        XCTAssertNil(event.item.countdown)
        XCTAssertFalse(draft(.event, rule: "FREQ=DAILY").canCountDown)
        XCTAssertTrue(draft(.event, rule: "FREQ=WEEKLY").canCountDown)
        XCTAssertFalse(draft(.task).setting { $0.setWhen(.unscheduled) }.canCountDown)
    }
}

private extension ItemDraft {
    func setting(_ change: (inout ItemDraft) -> Void) -> ItemDraft {
        var copy = self
        change(&copy)
        return copy
    }
}
