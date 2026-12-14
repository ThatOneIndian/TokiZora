import XCTest
import TokizoraCoreKit
@testable import Tokizora

@MainActor
final class TemplateTests: XCTestCase {
    private var file: SnapshotFile!

    override func setUp() async throws { file = SnapshotFile(url: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")) }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: file.url) }

    private func store() -> CalendarStore {
        CalendarStore(settings: AppSettings(defaults: UserDefaults(suiteName: UUID().uuidString)!), file: file, locale: { DeviceLocale() })
    }

    private func gym() -> CalendarItem {
        var item = CalendarItem(id: "g", title: "Gym", timeMode: .fixedUtc(startUtc: "2026-12-14T09:00:00Z", endUtc: "2026-12-14T10:15:00Z"))
        item.buffers = Buffers(prepMin: 10, travelMin: 15)
        return item
    }

    private func saveGymTemplate(_ store: CalendarStore) throws -> ItemTemplate {
        var template = try XCTUnwrap(store.template(from: gym()))
        XCTAssertEqual([template.id, template.name, template.title], ["", "Gym", "Gym"])
        template.id = "t1"
        XCTAssertTrue(store.saveTemplate(template))
        return template
    }

    func testATemplateFromAnItemSurvivesARelaunchAndStartsAQuickAdd() throws {
        let first = store()
        let template = try saveGymTemplate(first)
        XCTAssertEqual(template.durationMin, 75)
        XCTAssertEqual(store().templates.map(\.name), ["Gym"])
        let parsed = try XCTUnwrap(first.parse("/gym tomorrow 6pm"))
        XCTAssertEqual(parsed.tokens.first { $0.kind == "template" }?.label, "Gym")
        XCTAssertEqual(parsed.draft.buffers.prepMin, 10)
        XCTAssertEqual(parsed.draft.title, "Gym")
    }

    func testAddingFromATemplateIsOneUndoStepAndKeepsTheTemplate() throws {
        let store = store()
        _ = try saveGymTemplate(store)
        var item = try XCTUnwrap(store.parse("/gym tomorrow 6pm")?.draft)
        item.id = "new"
        XCTAssertTrue(store.save(item))
        store.undo()
        XCTAssertTrue(store.range(from: "2000-01-01", to: "2100-01-01")?.days.flatMap(\.timedItems).isEmpty ?? false)
        XCTAssertEqual(store.templates.map(\.name), ["Gym"], "undoing the event leaves the template")
    }

    func testRenamingAndDeletingATemplateCanBeUndone() throws {
        let store = store()
        var template = try saveGymTemplate(store)
        template.name = "Leg day"
        XCTAssertTrue(store.saveTemplate(template))
        XCTAssertEqual(store.templates.map(\.name), ["Leg day"])
        XCTAssertTrue(store.removeTemplate(template))
        XCTAssertEqual(store.toast?.action, .undo)
        XCTAssertTrue(store.templates.isEmpty)
        store.undo()
        XCTAssertEqual(store.templates.map(\.name), ["Leg day"])
    }

    func testTheSummaryListsTheBasics() throws {
        let template = try saveGymTemplate(store())
        XCTAssertEqual(template.summary(calendar: "Health"), "1h 15m · Health · 10m prep, 15m travel")
        var allDay = template
        allDay.time = .allDay
        allDay.durationMin = nil
        allDay.buffers = Buffers()
        XCTAssertEqual(allDay.summary(calendar: nil), "All day")
    }
}
