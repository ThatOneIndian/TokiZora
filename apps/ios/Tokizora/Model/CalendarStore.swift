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
    private(set) var layerColors: [String: String] = [:]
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
            layerColors = engine.layerColors()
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

    /// A form with a copy of an item, not saved yet.
    func duplicate(_ item: CalendarItem) -> ItemDraft? {
        (try? engine.duplicate(item)).map { ItemDraft(item: $0, isNew: true, viewZone: settings.viewZone) }
    }

    /// A form for an item. An occurrence shows its series' rule, so that the form can change it.
    func draft(_ item: CalendarItem) -> ItemDraft {
        var item = item
        if let series = series(of: item) { item.rrule = series.rrule }
        return ItemDraft(item: item, isNew: false, viewZone: settings.viewZone)
    }

    struct CalendarRow: Identifiable {
        var layer: Layer
        var count: Int
        var id: String { layer.id }
    }

    /// Every calendar with how much is in it, a repeating item counting once.
    var calendars: [CalendarRow] {
        _ = revision
        let counts = Dictionary(grouping: ((try? engine.items()) ?? []).filter { $0.recurrenceMasterId == nil }, by: \.calendarId).mapValues(\.count)
        return ((try? engine.layers()) ?? []).map { CalendarRow(layer: $0, count: counts[$0.id] ?? 0) }
            .sorted { ($0.layer.isMain ? 0 : 1, $0.layer.displayName) < ($1.layer.isMain ? 0 : 1, $1.layer.displayName) }
    }

    /// The calendars an item can go in: hidden ones only when it is already there. Empty when it can't be moved.
    func choices(for draft: ItemDraft) -> [Layer] {
        _ = revision
        // The changed days of a series would stay behind.
        guard draft.isNew || (draft.original.rrule == nil && !draft.isOccurrence) else { return [] }
        let current = draft.item.calendarId
        let all = (try? engine.layers()) ?? []
        var layers = all.filter { $0.isWritable && ($0.subscription.showOnHome || $0.id == current) }
        if !all.contains(where: \.isMain) { layers.insert(Layer(id: "local", name: "Local"), at: 0) }
        guard layers.count > 1, layers.contains(where: { $0.id == current }) else { return [] }
        return layers.sorted { ($0.isMain ? 0 : 1, $0.displayName) < ($1.isMain ? 0 : 1, $1.displayName) }
    }

    func nameProblem(_ name: String, for layer: Layer?) -> String? {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.count > 60 { return "Keep the name under 60 characters." }
        let isTaken = ((try? engine.layers()) ?? []).contains { $0.id != layer?.id && $0.displayName.lowercased() == name.lowercased() }
        return isTaken ? "You already have a calendar with that name." : nil
    }

    /// Adds a calendar, or renames and recolours `layer`.
    @discardableResult
    func saveCalendar(_ layer: Layer?, name: String, color: String?) -> Bool {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        var next = layer ?? Layer(id: Engine.newId("calendar"), name: name)
        if name != next.displayName { next.name = name }
        next.colorHex = color
        next.subscription.colorOverride = nil
        return change { try $0.saveLayer(next) }
    }

    /// Writes an `.ics` file to hand to another app: one item, one calendar, or everything.
    func exportFile(item: String? = nil, calendar: String? = nil) -> URL? {
        let folder = URL.temporaryDirectory.appending(path: "export")
        do {
            let export = try engine.exportIcs(itemId: item, calendarId: calendar, tz: settings.viewZone.identifier)
            try? FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appending(path: export.fileName)
            try Data(export.text.utf8).write(to: url, options: .completeFileProtection)
            return url
        } catch {
            toast = Toast(text: "That couldn’t be exported.", isError: true)
            return nil
        }
    }

    /// The repeating item an occurrence belongs to.
    func series(of item: CalendarItem) -> CalendarItem? { item.recurrenceMasterId.flatMap(stored) }

    func search(_ query: String) -> [SearchHit] {
        _ = revision
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return [] }
        return (try? engine.search(query, tz: settings.viewZone.identifier)) ?? []
    }

    /// A trip day by day, or nil once it is gone.
    func tripPlan(_ id: String) -> TripPlan? {
        _ = revision
        return try? engine.tripPlan(id, tz: settings.viewZone.identifier)
    }

    func findTime(_ options: FindTimeOptions) -> [OpenTime] {
        _ = revision
        return (try? engine.findTime(options, tz: settings.viewZone.identifier)) ?? []
    }

    func parse(_ text: String, now: Date = .now) -> ParsedQuickAdd? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let zone = settings.viewZone
        return try? engine.parse(text, nowLocal: CivilTime.local(now, in: zone), tz: zone.identifier)
    }

    // MARK: Changing

    @discardableResult
    func save(_ item: CalendarItem) -> Bool { change { try $0.save(item) } }

    @discardableResult
    func save(_ item: CalendarItem, from base: CalendarItem, scope: SeriesScope) -> Bool {
        change { try $0.editSeries(base, to: item, scope: scope, tz: settings.viewZone.identifier) }
    }

    /// The item as it would be after a drag, for `save`.
    func adjusted(_ item: CalendarItem, minutes: Int, lengthDeltaMin: Int) -> CalendarItem? {
        var next = item
        guard let time = try? engine.adjusted(item.timeMode, tz: settings.viewZone.identifier, minutes: minutes, lengthDeltaMin: lengthDeltaMin) else { return nil }
        next.timeMode = time
        return next
    }

    @discardableResult
    func importFile(_ url: URL) -> Bool {
        let isScoped = url.startAccessingSecurityScopedResource()
        defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= Self.maxImportBytes, let data = try? Data(contentsOf: url) else {
            toast = Toast(text: size > Self.maxImportBytes ? "That file is too big for a calendar." : "That file couldn’t be opened.", isError: true)
            return false
        }
        return importIcs(String(decoding: data, as: UTF8.self))
    }

    @discardableResult
    func importIcs(_ text: String) -> Bool {
        var result: IcsImport?
        guard change({ engine in
            result = try engine.importIcs(text)
            return result?.mutation
        }), let result else { return false }
        let isNew = result.imported + result.updated > 0
        var message = result.imported > 0 ? "Added “\(result.layerName)”." : isNew ? "Updated “\(result.layerName)”." : "Nothing new in “\(result.layerName)”."
        if result.failed > 0 { message += " \(result.failed) \(result.failed == 1 ? "item" : "items") couldn’t be read." }
        toast = Toast(text: message, action: isNew ? .undo : nil)
        return true
    }

    private static let maxImportBytes = 25 * 1024 * 1024

    @discardableResult
    func setShown(_ layer: Layer, _ isShown: Bool) -> Bool {
        var subscription = layer.subscription
        subscription.showOnHome = isShown
        return change { try $0.subscribe(layer.id, subscription) }
    }

    @discardableResult
    func removeCalendar(_ layer: Layer) -> Bool { change { try $0.removeLayer(layer.id) } }

    @discardableResult
    func removeFollowing(_ item: CalendarItem) -> Bool { change { try $0.removeFollowing(item, tz: settings.viewZone.identifier) } }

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

    /// "Running late" on an alert: moves that event and the rest of its day, in one undo step.
    /// Returns how many moved, or nil when the calendar could not be changed.
    func runningLate(for start: Date, by minutes: Int, now: Date = .now) -> Int? {
        let zone = settings.viewZone
        // The alert may be answered after the event began, or the evening before a midnight event.
        let from = CivilTime.day(now, in: zone) == CivilTime.day(start, in: zone) ? min(now, start) : start
        var moved = 0
        let isDone = change {
            let result = try $0.shiftRemaining(date: CivilTime.day(from, in: zone), afterMinute: CivilTime.minuteOfDay(from, in: zone),
                                               deltaMin: minutes, tz: zone.identifier)
            moved = result.affectedIds.count
            return result
        }
        return isDone ? moved : nil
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
            layerColors = engine.layerColors()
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
        updateWidget()
        return true
    }

    /// Gives the home-screen widget the calendar as it is now. Test calendars stay out of it.
    func updateWidget() {
        guard isReady, file.url == SnapshotFile.standard.url, let snapshot = try? engine.snapshot() else { return }
        WidgetData(snapshot: snapshot, appearance: settings.appearance.rawValue, fixedZone: settings.fixedZone).publish()
    }

    static func message(for error: Error) -> String {
        switch (error as? EngineError)?.kind {
        case "itemNotFound": "That item no longer exists."
        case "layerReadOnly": "This calendar is read-only for you."
        case "invalidTimeRange": "The end is before the start."
        case "seriesDaysFixed": "These repeat on set days, so they can’t all move to another day. Move only this one."
        case "invalidIcs": "That isn’t a calendar (.ics) file."
        case "invalidRecurrenceRule": "That repeat setting isn’t supported."
        default: "That change couldn’t be made."
        }
    }
}
