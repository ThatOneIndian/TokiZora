import Foundation
import Observation
import TokizoraCoreKit

/// App state: the engine, what is on screen, and saving. All engine calls go through here.
@MainActor @Observable
final class CalendarStore {
    struct Toast: Equatable {
        enum Action { case undo, redo }
        var id = UUID()
        var text: String
        var action: Action?
        var isError = false
    }

    private(set) var today: String
    var selectedDay: String
    var toast: Toast?
    private(set) var canUndo = false
    private(set) var canRedo = false
    /// Read by every query so views refresh after a change.
    private(set) var revision = 0
    /// False when the saved calendar could not be opened; nothing is written until it can.
    private(set) var isReady = false

    let settings: AppSettings
    private let file: SnapshotFile
    private var engine = Engine()

    init(settings: AppSettings, file: SnapshotFile = .standard) {
        self.settings = settings
        self.file = file
        let day = CivilTime.day(.now, in: settings.viewZone)
        today = day
        selectedDay = day
        load()
    }

    // MARK: Loading

    func load() {
        guard !isReady else { return }
        do {
            guard let json = try file.read() else {
                isReady = true
                return
            }
            do {
                engine = try Engine(snapshot: json)
            } catch {
                _ = try file.setAside()
                toast = Toast(text: "Your saved calendar couldn’t be read. It was kept aside and a new one started.", isError: true)
            }
            isReady = true
            revision += 1
        } catch {
            toast = Toast(text: "Your calendar can’t be opened right now. Unlock your iPhone and try again.", isError: true)
        }
    }

    /// Called when the app becomes active and every minute: follows midnight and zone changes.
    func refreshToday(now: Date = .now) {
        load()
        let next = CivilTime.day(now, in: settings.viewZone)
        guard next != today else { return }
        if selectedDay == today { selectedDay = next }
        today = next
    }

    // MARK: Reading

    func day(_ date: String, hourHeight: Double, seamHeight: Double) -> ProjectedDay? {
        _ = revision
        let quiet = Engine.QuietConfig(collapsed: settings.quietHoursCollapsed, pxPerHour: hourHeight, seamPx: seamHeight)
        return try? engine.day(date, tz: settings.viewZone.identifier, quiet: quiet)
    }

    func range(from start: String, to end: String) -> ProjectedRange? {
        _ = revision
        return try? engine.range(start, end, tz: settings.viewZone.identifier)
    }

    var unscheduled: [CalendarItem] {
        _ = revision
        return (try? engine.unscheduled()) ?? []
    }

    func alerts(leadMin: Int, days: Int) -> [EventAlert]? {
        guard isReady else { return nil }
        return try? engine.alerts(tz: settings.viewZone.identifier, leadMin: leadMin, days: days)
    }

    /// One event as shown on the calendar, looked up around its start.
    func occurrence(_ id: String, near start: Date) -> TimedItem? {
        let day = CivilTime.day(start, in: settings.viewZone)
        return range(from: CivilTime.addDays(day, -1), to: CivilTime.addDays(day, 1))?
            .days.flatMap(\.timedItems).first { $0.occurrenceId == id }
    }

    /// The stored item for an id, e.g. the series behind one occurrence.
    func stored(_ id: String) -> CalendarItem? { (try? engine.item(id)) ?? nil }

    func parse(_ text: String, now: Date = .now) -> ParsedQuickAdd? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let zone = settings.viewZone
        return try? engine.parse(text, nowLocal: CivilTime.local(now, in: zone), tz: zone.identifier)
    }

    // MARK: Changing

    @discardableResult
    func save(_ item: CalendarItem) -> Bool { change { try $0.save(item) } }

    @discardableResult
    func remove(_ item: CalendarItem) -> Bool { change { try $0.remove(item) } }

    @discardableResult
    func removeSeries(of item: CalendarItem) -> Bool { change { try $0.delete(item.recurrenceMasterId ?? item.id) } }

    @discardableResult
    func toggleDone(_ item: CalendarItem) -> Bool {
        var next = item
        next.isCompleted.toggle()
        return save(next)
    }

    @discardableResult
    func runningLate(by minutes: Int, now: Date = .now) -> Bool {
        let zone = settings.viewZone
        return change {
            try $0.shiftRemaining(date: CivilTime.day(now, in: zone), afterMinute: CivilTime.minuteOfDay(now, in: zone),
                                  deltaMin: minutes, tz: zone.identifier)
        }
    }

    func undo() { change(then: .redo) { try $0.undo() } }
    func redo() { change { try $0.redo() } }

    @discardableResult
    private func change(then action: Toast.Action = .undo, _ body: (Engine) throws -> MutationResult?) -> Bool {
        guard isReady else {
            load()
            return false
        }
        do {
            guard let result = try body(engine) else { return false }
            canUndo = result.canUndo
            canRedo = result.canRedo
            revision += 1
            toast = Toast(text: result.undoLabel, action: result.affectedIds.isEmpty ? nil : action)
        } catch {
            toast = Toast(text: Self.message(for: error), isError: true)
            return false
        }
        do {
            try file.write(engine.snapshot())
        } catch {
            toast = Toast(text: "This change isn’t saved yet. Check that your iPhone has free space.", isError: true)
        }
        return true
    }

    static func message(for error: Error) -> String {
        switch (error as? EngineError)?.kind {
        case "itemNotFound": "That item no longer exists."
        case "layerReadOnly": "This calendar is read-only for you."
        case "invalidTimeRange": "The end is before the start."
        case "invalidRecurrenceRule": "That repeat setting isn’t supported."
        default: "That change couldn’t be made."
        }
    }
}
