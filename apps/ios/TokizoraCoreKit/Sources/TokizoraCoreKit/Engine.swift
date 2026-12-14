import Foundation

public struct EngineError: Error, Equatable {
    /// Shared `CoreError` kind name, e.g. `itemNotFound`.
    public let kind: String
    public let detail: String
}

/// Typed front for `TokizoraFfiEngine`: one JSON request in, one JSON result out
/// (`EngineRequest` in crates/tokizora-core/src/api.rs).
public final class Engine {
    private let ffi: TokizoraFfiEngine
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init() { ffi = TokizoraFfiEngine() }

    public init(snapshot: String) throws {
        do { ffi = try TokizoraFfiEngine.fromSnapshotJson(json: snapshot) } catch { throw Self.map(error) }
    }

    public var canUndo: Bool { ffi.canUndo() }
    public var canRedo: Bool { ffi.canRedo() }

    // MARK: Reads

    public func items() throws -> [CalendarItem] { try call(Request(method: "listItems")) }
    public func unscheduled() throws -> [CalendarItem] { try call(Request(method: "listUnscheduled")) }

    public func item(_ id: String) throws -> CalendarItem? {
        try call(Request(method: "getItem", itemId: id))
    }

    public func day(_ date: String, tz: String, quiet: QuietConfig) throws -> ProjectedDay {
        try call(Request(method: "projectDay", date: date, viewTz: tz, quietHours: quiet))
    }

    public func range(_ start: String, _ end: String, tz: String) throws -> ProjectedRange {
        try call(Request(method: "projectRange", startDate: start, endDate: end, viewTz: tz))
    }

    /// The whole weeks that show a month (`YYYY-MM`), from the first day of the week on.
    public func month(_ month: String, tz: String) throws -> ProjectedRange {
        try call(Request(method: "projectMonth", viewTz: tz, month: month))
    }

    public func holidayCalendars() throws -> [HolidayCalendar] { try call(Request(method: "listHolidayCalendars")) }

    public func preferences() throws -> EnginePreferences { try call(Request(method: "getPreferences")) }

    /// How the phone writes times and starts weeks, and the zone it is in. Not stored: send it whenever
    /// an engine is made.
    public func setDeviceLocale(hour12: Bool, weekStart: WeekStart, timeZone: String? = nil) throws {
        _ = try raw(Request(method: "setDeviceLocale", hour12: hour12, weekStart: weekStart, timeZone: timeZone))
    }

    /// Alerts for events that have not started, soonest first.
    public func alerts(tz: String, leadMin: Int, days: Int) throws -> [EventAlert] {
        try call(Request(method: "upcomingAlerts", viewTz: tz, leadMin: leadMin, days: days))
    }

    public func parse(_ input: String, nowLocal: String, tz: String) throws -> ParsedQuickAdd {
        try call(Request(method: "parseQuickAdd", viewTz: tz, input: input, referenceLocal: nowLocal))
    }

    /// Upcoming first, then undated, then past.
    public func search(_ query: String, tz: String) throws -> [SearchHit] {
        try call(Request(method: "searchItems", viewTz: tz, query: query))
    }

    /// Open times for a new event, soonest first.
    public func findTime(_ options: FindTimeOptions, tz: String) throws -> [OpenTime] {
        try call(Request(method: "findTime", viewTz: tz, options: .find(options)))
    }

    /// Open times as text to send to somebody, a line each; with `otherTz` also in their time.
    public func formatSlots(_ times: [OpenTime], tz: String, otherTz: String? = nil) throws -> String {
        let slots = times.map { Slot(startUtc: $0.startUtc, endUtc: $0.endUtc) }
        return try call(Request(method: "formatSlots", viewTz: tz, slots: slots, otherTz: otherTz))
    }

    /// Days until trips and marked items, soonest first.
    public func countdowns(tz: String, limit: Int? = nil) throws -> [Countdown] {
        try call(Request(method: "countdowns", viewTz: tz, limit: limit))
    }

    /// Drafts to review for the events in a block of text.
    public func findEvents(in text: String, nowLocal: String, tz: String) throws -> [CalendarItem] {
        try call(Request(method: "findEventsInText", viewTz: tz, referenceLocal: nowLocal, text: text))
    }

    public func cities() throws -> [SkyCity] { try call(Request(method: "listCities")) }

    /// Sun and moon of each day in the chosen city; empty when none is chosen.
    public func sky(_ start: String, _ end: String) throws -> [SkyDay] {
        try call(Request(method: "sky", startDate: start, endDate: end))
    }

    /// Daylight every quarter of an hour from 00:00 to 24:00.
    public func skyLight(_ date: String, tz: String) throws -> [LightStop] {
        try call(Request(method: "skyLight", date: date, viewTz: tz))
    }

    /// Unscheduled items by week and month.
    public func taskBuckets(tz: String) throws -> TaskBuckets { try call(Request(method: "taskBuckets", viewTz: tz)) }

    /// The last times and the next ones.
    public func lifeLog(_ query: String, tz: String, limit: Int? = nil) throws -> LifeLog {
        try call(Request(method: "searchLog", viewTz: tz, query: query, limit: limit))
    }

    /// Latest deletion first.
    public func trash() throws -> [TrashLine] { try call(Request(method: "listTrash")) }

    /// Deletes for good: what is older than thirty days, or `all`, or one entry. There is no undo.
    @discardableResult
    public func purgeTrash(all: Bool = false, id: String? = nil) throws -> Int {
        try call(Request(method: "purgeTrash", all: all, trashId: id))
    }

    public func templates() throws -> [ItemTemplate] { try call(Request(method: "listTemplates")) }

    /// An item as a template to save, named after its title and still without an id.
    public func template(from item: CalendarItem) throws -> ItemTemplate {
        try call(Request(method: "templateFromItem", item: item))
    }

    /// A copy for another day, at `startMin` past midnight or at its own time of day. Changes nothing itself.
    public func duplicate(_ item: CalendarItem, to date: String, startMin: Int? = nil, tz: String) throws -> CalendarItem {
        try call(Request(method: "duplicateTo", date: date, viewTz: tz, item: item, newId: Self.newId(), startMin: startMin))
    }

    public func tripText(_ id: String, tz: String, format: TripText.Format) throws -> TripText {
        try call(Request(method: "tripText", viewTz: tz, id: id, format: format))
    }

    /// Twelve months at once; `calendarIds` narrows it to those calendars.
    public func year(_ year: Int, tz: String, calendarIds: [String]? = nil) throws -> YearPlan {
        try call(Request(method: "projectYear", viewTz: tz, year: year, calendarIds: calendarIds))
    }

    public func insights(_ start: String, _ end: String, tz: String) throws -> Insights {
        try call(Request(method: "insights", startDate: start, endDate: end, viewTz: tz))
    }

    /// Travel times to look up. The answers go to `applyTravel`.
    public func travelRequests(_ start: String, _ end: String, tz: String, force itemId: String? = nil) throws -> [TravelRequest] {
        try call(Request(method: "planTravelRequests", startDate: start, endDate: end, viewTz: tz, forceItemId: itemId))
    }

    /// Stores looked-up times. Not an undo step.
    public func applyTravel(_ answers: [TravelAnswer]) throws -> TravelApplied {
        try call(Request(method: "applyTravelEstimates", estimates: answers, recordHistory: false))
    }

    /// A trip day by day.
    public func tripPlan(_ id: String, tz: String) throws -> TripPlan {
        try call(Request(method: "tripPlan", viewTz: tz, id: id))
    }

    /// A fresh copy to change and save as a new item. Changes nothing itself.
    public func duplicate(_ item: CalendarItem) throws -> CalendarItem {
        try call(Request(method: "duplicateItem", item: item, newId: Self.newId()))
    }

    /// The time an item gets when it is dragged. Nothing is stored yet.
    public func adjusted(_ time: TimeMode, tz: String, minutes: Int, lengthDeltaMin: Int) throws -> TimeMode {
        try call(Request(method: "adjustTime", viewTz: tz, timeMode: time, minutes: minutes, lengthDeltaMin: lengthDeltaMin))
    }

    /// `.ics` text of one item or calendar, or of everything.
    public func exportIcs(itemId: String? = nil, calendarId: String? = nil, tz: String) throws -> IcsExport {
        try call(Request(method: "exportIcs", viewTz: tz, options: .export(calendarId: calendarId, itemId: itemId)))
    }

    /// Everything stored as one file. The caller writes it somewhere.
    public func exportBackup(tz: String) throws -> Backup { try call(Request(method: "exportBackup", viewTz: tz)) }

    /// Says what is in a backup without changing anything.
    public func inspectBackup(_ text: String, tz: String) throws -> BackupSummary {
        try call(Request(method: "inspectBackup", viewTz: tz, text: text))
    }

    /// Replaces everything with a backup and clears undo; on an error nothing changes. The caller
    /// keeps `replaced` as a file before saving.
    public func restoreBackup(_ text: String, tz: String) throws -> Restored {
        try call(Request(method: "restoreBackup", viewTz: tz, text: text))
    }

    public func travel() throws -> TravelState { try call(Request(method: "getTravelState")) }

    /// Fills in travel times from built-in demo estimates. Not an undo step.
    public func refreshDemoTravel(_ start: String, _ end: String, tz: String) throws -> DemoTravel {
        try call(Request(method: "refreshDemoTravel", startDate: start, endDate: end, viewTz: tz))
    }

    /// Shows events of the phone's own calendars, read-only. The engine never saves them.
    public func setDevice(_ content: DeviceContent) throws {
        _ = try raw(Request(method: "setDeviceCalendars", calendars: content.calendars, events: content.events))
    }

    public func layers() throws -> [Layer] { try call(Request(method: "listLayers")) }
    /// The colour of each calendar that has one.
    public func layerColors() -> [String: String] {
        Dictionary(((try? layers()) ?? []).compactMap { layer in layer.color.map { (layer.id, $0) } }, uniquingKeysWith: { $1 })
    }

    public func snapshot() throws -> String { try raw(Request(method: "exportSnapshot")) }

    // MARK: Changes

    public func create(_ item: CalendarItem) throws -> MutationResult { try apply(Command(kind: "createItem", item: item)) }
    public func importIcs(_ text: String) throws -> IcsImport { try call(Request(method: "importIcs", text: text)) }

    public func subscribe(_ layerId: String, _ subscription: LayerSubscription) throws -> MutationResult {
        try apply(Command(kind: "setLayerSubscription", layerId: layerId, subscription: subscription))
    }

    /// Adds a calendar or changes its name and colour. Only for calendars that aren't shared: `Layer` keeps just a part of `sharing`.
    public func saveLayer(_ layer: Layer) throws -> MutationResult { try apply(Command(kind: "upsertLayer", layer: layer)) }

    /// Removes a calendar and everything in it.
    public func removeLayer(_ id: String) throws -> MutationResult { try apply(Command(kind: "deleteLayer", layerId: id, cascade: true)) }

    /// Replaces every preference, so start from `preferences()`.
    public func setPreferences(_ preferences: EnginePreferences) throws -> MutationResult {
        try apply(Command(kind: "setPreferences", preferences: preferences))
    }

    public func setTravel(_ settings: TravelSettings) throws -> MutationResult {
        try apply(Command(kind: "setTravelSettings", settings: settings))
    }

    public func update(_ item: CalendarItem) throws -> MutationResult { try apply(Command(kind: "updateItem", item: item)) }
    public func delete(_ id: String) throws -> MutationResult { try apply(Command(kind: "deleteItem", itemId: id)) }

    /// Changes one occurrence (`base` as it was shown), it and the following ones, or the whole series.
    public func editSeries(_ base: CalendarItem, to item: CalendarItem, scope: SeriesScope, tz: String, travel: TravelChange? = nil) throws -> MutationResult {
        // The plan goes first: the second half of a split takes it over.
        try apply([travel?.command, Command(kind: "editSeries", item: item, base: base, scope: scope, newId: Self.newId(), viewTz: tz)])
    }

    /// A new travel plan for an item or series, `nil` to go back to its own travel minutes.
    public struct TravelChange {
        public var itemId: String
        public var plan: TravelPlan?
        public init(itemId: String, plan: TravelPlan?) { (self.itemId, self.plan) = (itemId, plan) }
        fileprivate var command: Command { Command(kind: "setTravelPlan", itemId: itemId, plan: plan) }
    }

    public func setTravel(_ change: TravelChange) throws -> MutationResult { try apply(change.command) }

    /// Ends a series just before this occurrence.
    public func removeFollowing(_ item: CalendarItem, tz: String) throws -> MutationResult {
        try apply(Command(kind: "deleteFollowing", itemId: item.recurrenceMasterId, originalStart: item.originalStartUtc, viewTz: tz))
    }

    /// Moves everything still ahead today by `deltaMin`.
    public func shiftRemaining(date: String, afterMinute: Int, deltaMin: Int, tz: String) throws -> MutationResult {
        try call(Request(method: "bulkShiftRemaining", date: date, viewTz: tz, afterMinute: afterMinute, deltaMin: deltaMin))
    }

    /// Moves what can move up to the next fixed plan. A `preview` changes nothing.
    public func runLate(date: String, afterMinute: Int, deltaMin: Int, tz: String, preview: Bool = false) throws -> RunLate {
        try call(Request(method: "runLate", date: date, viewTz: tz, afterMinute: afterMinute, deltaMin: deltaMin, preview: preview))
    }

    /// Adds several new items as one undo step.
    public func create(_ items: [CalendarItem]) throws -> MutationResult { try apply(items.map { Command(kind: "createItem", item: $0) }) }

    public func saveTemplate(_ template: ItemTemplate) throws -> MutationResult {
        try apply(Command(kind: "upsertTemplate", template: template))
    }
    public func removeTemplate(_ id: String) throws -> MutationResult { try apply(Command(kind: "deleteTemplate", templateId: id)) }

    /// Takes an item off its time and into this week or month; without `span` it is just unscheduled.
    public func setBucket(_ itemId: String, _ span: Bucket.Span?, tz: String) throws -> MutationResult {
        try apply(Command(kind: "setBucket", itemId: itemId, viewTz: tz, span: span))
    }

    public func saveNote(_ note: DayNote) throws -> MutationResult { try apply(Command(kind: "upsertDayNote", note: note)) }
    public func removeNote(_ id: String) throws -> MutationResult { try apply(Command(kind: "deleteDayNote", noteId: id)) }
    public func restoreFromTrash(_ id: String) throws -> MutationResult { try apply(Command(kind: "restoreFromTrash", trashId: id)) }

    public func undo() throws -> MutationResult? { try call(Request(method: "undo")) }
    public func redo() throws -> MutationResult? { try call(Request(method: "redo")) }

    /// Saves an edit. One occurrence of a series is stored as an exception, leaving the series alone
    /// (same rules as apps/web/src/utils/occurrenceOps.ts).
    public func save(_ item: CalendarItem, travel: TravelChange? = nil) throws -> MutationResult {
        try apply([saving(item), travel?.command])
    }

    private func saving(_ item: CalendarItem) throws -> Command {
        if try self.item(item.id) != nil { return Command(kind: "updateItem", item: item) }
        guard item.recurrenceMasterId != nil else { return Command(kind: "createItem", item: item) }
        var exception = item
        exception.rrule = nil
        if let existing = try storedException(for: item) {
            exception.id = existing.id
            return Command(kind: "updateItem", item: exception)
        }
        exception.id = Self.newId("override")
        return Command(kind: "createItem", item: exception)
    }

    /// Deletes an item. One occurrence of a series is cancelled, or the series would show it again.
    public func remove(_ item: CalendarItem) throws -> MutationResult {
        let stored = try self.item(item.id)
        guard item.recurrenceMasterId != nil else { return try delete(item.id) }
        if var exception = try stored ?? storedException(for: item) {
            exception.isCancelled = true
            return try update(exception)
        }
        var cancelled = item
        cancelled.id = Self.newId("cancel")
        cancelled.rrule = nil
        cancelled.isCancelled = true
        return try create(cancelled)
    }

    public static func newId(_ prefix: String = "item") -> String { "\(prefix)-\(UUID().uuidString.lowercased())" }

    // MARK: Plumbing

    public struct QuietConfig: Encodable {
        public var collapsed: Bool
        public var pxPerHour: Double
        public var seamPx: Double
        public init(collapsed: Bool, pxPerHour: Double, seamPx: Double) {
            (self.collapsed, self.pxPerHour, self.seamPx) = (collapsed, pxPerHour, seamPx)
        }
    }

    fileprivate struct Command: Encodable {
        var kind: String
        var item: CalendarItem?
        var itemId: String?
        var base: CalendarItem?
        var scope: SeriesScope?
        var newId: String?
        var originalStart: String?
        var viewTz: String?
        var layer: Layer?
        var layerId: String?
        var subscription: LayerSubscription?
        var cascade: Bool?
        var plan: TravelPlan?
        var settings: TravelSettings?
        var preferences: EnginePreferences?
        var template: ItemTemplate?
        var templateId: String?
        var span: Bucket.Span?
        var note: DayNote?
        var noteId: String?
        var trashId: String?
        var commands: [Command]?
    }

    private struct Slot: Encodable { var startUtc: String, endUtc: String }

    private enum Options: Encodable {
        case export(calendarId: String?, itemId: String?)
        case find(FindTimeOptions)

        func encode(to encoder: Encoder) throws {
            switch self {
            case let .export(calendarId, itemId): try ["calendarId": calendarId, "itemId": itemId].compactMapValues(\.self).encode(to: encoder)
            case let .find(options): try options.encode(to: encoder)
            }
        }
    }

    private struct Request: Encodable {
        var method: String
        var itemId: String?
        var date: String?
        var startDate: String?
        var endDate: String?
        var viewTz: String?
        var quietHours: QuietConfig?
        var input: String?
        var referenceLocal: String?
        var afterMinute: Int?
        var deltaMin: Int?
        var leadMin: Int?
        var days: Int?
        var query: String?
        var timeMode: TimeMode?
        var minutes: Int?
        var lengthDeltaMin: Int?
        var text: String?
        var options: Options?
        var command: Command?
        var id: String?
        var item: CalendarItem?
        var newId: String?
        var calendars: [Layer]?
        var events: [CalendarItem]?
        var month: String?
        var hour12: Bool?
        var weekStart: WeekStart?
        var timeZone: String?
        var slots: [Slot]?
        var otherTz: String?
        var limit: Int?
        var all: Bool?
        var trashId: String?
        var startMin: Int?
        var format: TripText.Format?
        var year: Int?
        var calendarIds: [String]?
        var forceItemId: String?
        var estimates: [TravelAnswer]?
        var recordHistory: Bool?
        var preview: Bool?
    }

    private func storedException(for item: CalendarItem) throws -> CalendarItem? {
        guard let master = item.recurrenceMasterId, let start = item.originalStartUtc else { return nil }
        return try items().first { $0.recurrenceMasterId == master && $0.originalStartUtc == start }
    }

    private func apply(_ command: Command) throws -> MutationResult {
        try call(Request(method: "applyCommand", command: command))
    }

    /// Several changes as one undo step.
    private func apply(_ commands: [Command?]) throws -> MutationResult {
        let commands = commands.compactMap(\.self)
        return try apply(commands.count == 1 ? commands[0] : Command(kind: "batch", commands: commands))
    }

    private func raw(_ request: Request) throws -> String {
        let json = String(decoding: try encoder.encode(request), as: UTF8.self)
        do { return try ffi.dispatchJson(request: json, nowMs: nil) } catch { throw Self.map(error) }
    }

    private func call<T: Decodable>(_ request: Request) throws -> T {
        try decoder.decode(T.self, from: Data(raw(request).utf8))
    }

    private static func map(_ error: Error) -> Error {
        guard case let FfiError.Engine(kind, detail) = error else { return error }
        return EngineError(kind: kind, detail: detail)
    }
}
