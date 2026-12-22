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
    var selectedDay: String { didSet { if selectedDay != oldValue { refreshTravel() } } }
    var toast: Toast?
    private(set) var canUndo = false
    private(set) var canRedo = false
    /// Read by every query so views refresh after a change.
    private(set) var revision = 0
    private(set) var layerColors: [String: String] = [:]
    private(set) var travel = TravelState()
    /// The engine's own settings, such as the week start chosen in Settings.
    private(set) var preferences = EnginePreferences()
    /// How this iPhone writes times and starts weeks, as last sent to the engine.
    private(set) var locale: DeviceLocale
    /// Planned events with no known starting place.
    private(set) var noOrigin: Set<String> = []
    /// False when the saved calendar could not be opened; nothing is written until it can.
    private(set) var isReady = false
    /// The app opened with no calendar file at all, and the first-run sheet has not been shown. A damaged
    /// or locked file counts as data, so an existing install never sees it.
    private(set) var setupPending = false
    /// The newest copy of what the last restore replaced, to bring back.
    private(set) var replaced: Replaced?
    /// Goes up with each import; `items` is how many it added or updated.
    private(set) var lastImport = ImportEvent()

    struct Replaced: Equatable { var url: URL, date: Date }
    struct ImportEvent: Equatable { var serial = 0, items = 0 }

    let settings: AppSettings
    private let file: SnapshotFile
    private let readLocale: () -> DeviceLocale
    /// Every new engine is told how the phone writes times and starts weeks, before anything is read from it.
    private var engine = Engine() { didSet { sendLocale() } }
    private var device = DeviceContent()
    @ObservationIgnored private var skyCache: (city: String, days: [String: SkyDay]) = ("", [:])
    @ObservationIgnored private var lightCache: (key: String, stops: [LightStop])?
    @ObservationIgnored private var cityList: [SkyCity]?
    @ObservationIgnored private var countdownCache: (revision: Int, today: String, list: [Countdown])?
    /// What the Share extension and the widget left; nil where there is no app group.
    var outbox = Outbox.standard
    /// Looks trips up when Apple Maps is on.
    var lookup = TravelLookup.standard
    private var isLookingUp = false
    /// The calendar was saved or replaced.
    @ObservationIgnored var onSaved: () -> Void = {}

    init(settings: AppSettings, file: SnapshotFile = .standard, locale: @escaping () -> DeviceLocale = { .current }) {
        self.settings = settings
        self.file = file
        readLocale = locale
        self.locale = locale()
        let day = CivilTime.day(.now, in: settings.viewZone)
        today = day
        selectedDay = day
        sendLocale()
        // The file's presence is what tells a new install from an old one. An install from before the
        // sheet existed is marked as having seen it, without a word.
        let isNew = !FileManager.default.fileExists(atPath: file.url.path)
        if !isNew { settings.setupSeen = true }
        setupPending = isNew && !settings.setupSeen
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
            replaced = file.replacedCopies().first.flatMap { url in SnapshotFile.replacedDate(url).map { Replaced(url: url, date: $0) } }
            adopt(engine)
            if let gone = try? engine.purgeTrash(), gone > 0 { persist() } // What has been in the trash for thirty days.
        } catch {
            toast = Toast(text: "Your calendar can’t be opened right now. Unlock your \(Device.name) and try again.", isError: true)
        }
    }

    /// Starts using `next` as the calendar: everything the app does after an engine is loaded or replaced.
    private func adopt(_ next: Engine) {
        engine = next
        try? engine.setDevice(device)
        (canUndo, canRedo) = (engine.canUndo, engine.canRedo)
        didChange()
        refreshTravel()
        updateWidget()
        onSaved()
    }

    /// Marked as seen before it is shown, so that even a crash never brings it back.
    func beginSetup() {
        settings.setupSeen = true
        setupPending = false
    }

    /// Changes the engine's preferences in one step without leaving an undo step or a toast: the change
    /// is made on a copy, saved, and the calendar continues from a fresh engine made from the saved text.
    @discardableResult
    func setPreferencesQuietly(_ next: EnginePreferences) -> Bool {
        guard isReady, next != preferences else { return true }
        do {
            let copy = try Engine(snapshot: engine.snapshot())
            _ = try copy.setPreferences(next)
            let saved = try copy.snapshot()
            try file.write(saved)
            adopt(try Engine(snapshot: saved))
            return true
        } catch {
            toast = Toast(text: "Those choices couldn’t be saved. Check that your \(Device.name) has free space.", isError: true)
            return false
        }
    }

    /// The zone the engine was last told the phone is in, for counting "days after it is done" from the right day.
    @ObservationIgnored private(set) var sentZone = ""

    private func sendLocale() {
        sentZone = settings.deviceZone.identifier
        try? engine.setDeviceLocale(hour12: locale.hour12, weekStart: locale.weekStart, timeZone: sentZone)
    }

    /// Follows a change of the phone's 24-Hour Time switch or first weekday, made while the app is open.
    func refreshLocale() {
        let next = readLocale()
        guard next != locale || settings.deviceZone.identifier != sentZone else { return }
        locale = next
        sendLocale()
        revision += 1
        updateWidget()
    }

    /// The first day of the week: the choice in Settings, else the phone's.
    var weekStart: WeekStart { preferences.weekStart ?? locale.weekStart }

    /// Called when the app becomes active and every minute: follows midnight and zone changes.
    func refreshToday(now: Date = .now) {
        load()
        updateDaylight(now: now)
        refreshTravel()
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

    /// The whole weeks that show a month (`YYYY-MM`), from the first day of the week on.
    func month(_ month: String) -> ProjectedRange? {
        _ = revision
        return try? engine.month(String(month.prefix(7)), tz: settings.viewZone.identifier)
    }

    /// The built-in holiday calendars with whether each is on.
    var holidayCalendars: [HolidayCalendar] {
        _ = revision
        return (try? engine.holidayCalendars()) ?? []
    }

    /// An all-day holiday looked up around a day, for a tap on the widget.
    func holiday(_ id: String, near start: Date) -> CalendarItem? {
        let day = CivilTime.day(start, in: settings.viewZone)
        return range(from: CivilTime.addDays(day, -1), to: CivilTime.addDays(day, 1))?.days.flatMap(\.allDayItems).first { $0.id == id && $0.isHoliday }
    }

    /// The to-do list by when it is meant for.
    var taskBuckets: TaskBuckets {
        _ = revision
        return (try? engine.taskBuckets(tz: settings.viewZone.identifier)) ?? TaskBuckets()
    }

    /// Moves a to-do to this week or this month, or to someday with `nil`.
    @discardableResult
    func setBucket(_ item: CalendarItem, _ span: Bucket.Span?) -> Bool { change { try $0.setBucket(item.id, span, tz: settings.viewZone.identifier) } }

    var unscheduled: [CalendarItem] {
        _ = revision
        return (try? engine.unscheduled()) ?? []
    }

    /// Days until trips and marked items, soonest first; asked again only after a change or at midnight.
    func countdowns() -> [Countdown] {
        _ = revision
        if let cache = countdownCache, cache.revision == revision, cache.today == today { return cache.list }
        let list = (try? engine.countdowns(tz: settings.viewZone.identifier)) ?? []
        countdownCache = (revision, today, list)
        return list
    }

    /// The cities the moon and sun can be shown for.
    var skyCities: [SkyCity] {
        if cityList == nil { cityList = (try? engine.cities()) ?? [] }
        return cityList ?? []
    }

    var skyCity: SkyCity? { preferences.skyCity.flatMap { id in skyCities.first { $0.id == id } } }
    var skyIsSouthern: Bool { (skyCity?.lat ?? 0) < 0 }

    /// Moon and sun of a day in the chosen city, nil when none is chosen. A miss asks the engine once
    /// for the weeks around it, so a month of cells costs one question.
    func sky(_ date: String) -> SkyDay? {
        guard let city = preferences.skyCity else { return nil }
        let key = "\(city)|\(preferences.goldenAboveHorizon)"
        if skyCache.city != key { skyCache = (key, [:]) }
        if skyCache.days[date] == nil {
            for day in (try? engine.sky(CivilTime.addDays(date, -15), CivilTime.addDays(date, 45))) ?? [] { skyCache.days[day.date] = day }
        }
        return skyCache.days[date]
    }

    @discardableResult
    func setGoldenAboveHorizon(_ isOn: Bool) -> Bool {
        var next = preferences
        next.goldenAboveHorizon = isOn
        guard next != preferences else { return true }
        guard change({ try $0.setPreferences(next) }) else { return false }
        toast = nil
        return true
    }

    /// On: the same event in several calendars shows once for each; off (the default): once, with "Also in".
    @discardableResult
    func setShowEveryCopy(_ isOn: Bool) -> Bool {
        var next = preferences
        next.showEveryCopy = isOn
        guard next != preferences else { return true }
        guard change({ try $0.setPreferences(next) }) else { return false }
        toast = nil
        return true
    }

    /// Daylight every quarter hour of a day in the view zone, 0 at night to 1 in full day; a day from six to six without a city.
    func light(_ day: String) -> [LightStop] {
        let key = "\(day)|\(settings.viewZone.identifier)|\(preferences.skyCity ?? "")"
        if lightCache?.key != key { lightCache = (key, (try? engine.skyLight(day, tz: settings.viewZone.identifier)) ?? []) }
        return lightCache?.stops ?? []
    }

    /// The light at a minute of the day, between the quarter hours.
    static func light(at minute: Int, in stops: [LightStop]) -> Double {
        guard let next = stops.firstIndex(where: { $0.min >= minute }) else { return stops.last?.light ?? 0 }
        guard next > 0, stops[next].min != minute else { return stops[next].light }
        let (a, b) = (stops[next - 1], stops[next])
        return a.light + (b.light - a.light) * Double(minute - a.min) / Double(b.min - a.min)
    }

    /// Day, by the sky: the flip is where the light passes one half. Checked when the clock ticks.
    private(set) var isDaylight = true

    /// Days (and "week") whose all-day drawer is open; kept while the app is open, not saved.
    var openAllDay: Set<String> = []

    private func updateDaylight(now: Date) {
        guard settings.appearance == .dynamic else { return }
        let zone = settings.viewZone
        let next = Self.light(at: CivilTime.minuteOfDay(now, in: zone), in: light(CivilTime.day(now, in: zone))) >= 0.5
        if next != isDaylight { isDaylight = next }
    }

    /// `nil` shows no moon or sun.
    @discardableResult
    func setSkyCity(_ id: String?) -> Bool {
        var next = preferences
        next.skyCity = id
        guard next != preferences else { return true }
        guard change({ try $0.setPreferences(next) }) else { return false }
        toast = nil
        return true
    }

    /// "in 12 days" for a trip that has not begun, else nil.
    func countdownPhrase(_ trip: CalendarItem) -> String? {
        trip.isTrip ? countdowns().first { $0.item.id == trip.id }.map { CountdownLine.phrase(days: $0.days) } : nil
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

    /// A copy on another day (and time of day, for a timed item), saved at once; the toast offers Undo.
    @discardableResult
    func duplicate(_ item: CalendarItem, to date: String, startMin: Int?) -> Bool {
        guard let copy = try? engine.duplicate(item, to: date, startMin: startMin, tz: settings.viewZone.identifier) else {
            toast = Toast(text: "That couldn’t be copied.", isError: true)
            return false
        }
        return save(copy)
    }

    /// A form for an item. An occurrence shows its series' rule, so that the form can change it.
    func draft(_ item: CalendarItem) -> ItemDraft {
        var item = item
        if let series = series(of: item) { item.rrule = series.rrule }
        var draft = ItemDraft(item: item, isNew: false, viewZone: settings.viewZone)
        draft.setTravel(travel.plans[item.travelKey])
        return draft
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

    func layer(_ id: String) -> Layer? {
        _ = revision
        return ((try? engine.layers()) ?? []).first { $0.id == id }
    }

    func nameProblem(_ name: String, for layer: Layer?) -> String? {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.count > 60 { return "Keep the name under 60 characters." }
        let isTaken = ((try? engine.layers()) ?? []).contains { $0.id != layer?.id && $0.displayName.lowercased() == name.lowercased() }
        return isTaken ? "You already have a calendar with that name." : nil
    }

    /// Adds a calendar, or renames and recolours `layer`.
    @discardableResult
    func saveCalendar(_ layer: Layer?, name: String, color: String?, alertLead: Int? = nil) -> Bool {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        var next = layer ?? Layer(id: Engine.newId("calendar"), name: name)
        if name != next.displayName { next.name = name }
        next.colorHex = color
        next.subscription.colorOverride = nil
        next.subscription.alertLeadMin = alertLead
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

    // MARK: Backups

    /// Everything as one file, or nil when it can't be made.
    func makeBackup() -> Backup? {
        isReady ? try? engine.exportBackup(tz: settings.viewZone.identifier) : nil
    }

    /// What is in a backup file, or nil with the reason on the toast. Changes nothing.
    func inspect(_ text: String) -> BackupSummary? {
        do { return try engine.inspectBackup(text, tz: settings.viewZone.identifier) } catch {
            toast = Toast(text: Self.restoreProblem(error), isError: true)
            return nil
        }
    }

    /// Text of the copy a restore made of the calendar it replaced.
    func replacedText() -> String? { replaced.flatMap { try? String(contentsOf: $0.url, encoding: .utf8) } }

    /// Replaces the whole calendar with a backup. Works on a copy of the engine: only when the old
    /// calendar is kept and the new one is saved does the screen change, so a failure changes nothing.
    @discardableResult
    func restore(_ text: String) -> Bool {
        guard isReady else {
            load()
            toast = Toast(text: "Your calendar can’t be opened right now. Unlock your \(Device.name) and try again.", isError: true)
            return false
        }
        let next: Engine, restored: Restored
        do {
            next = try Engine(snapshot: engine.snapshot())
            restored = try next.restoreBackup(text, tz: settings.viewZone.identifier)
        } catch {
            toast = Toast(text: Self.restoreProblem(error), isError: true)
            return false
        }
        var kept: URL?
        do {
            if let old = restored.replaced { kept = try file.keepReplaced(old.text) }
            try file.write(next.snapshot())
        } catch {
            if let kept { try? FileManager.default.removeItem(at: kept) }
            toast = Toast(text: "Your calendar wasn’t replaced, because it couldn’t be saved. Check that your \(Device.name) has free space.", isError: true)
            return false
        }
        if let kept {
            file.pruneReplaced(keeping: kept)
            replaced = SnapshotFile.replacedDate(kept).map { Replaced(url: kept, date: $0) }
        }
        adopt(next)
        toast = Toast(text: "Your calendar was replaced with the backup.")
        return true
    }

    /// The engine's own words for a file it won't take, shown as they are.
    static func restoreProblem(_ error: Error) -> String {
        guard let error = error as? EngineError, error.kind == "invalidBackup", let first = error.detail.first else {
            return "That backup couldn’t be read. Your calendar wasn’t changed."
        }
        return first.uppercased() + error.detail.dropFirst() + (error.detail.hasSuffix(".") ? "" : ".") + " Your calendar wasn’t changed."
    }

    /// The repeating item an occurrence belongs to.
    func series(of item: CalendarItem) -> CalendarItem? { item.recurrenceMasterId.flatMap(stored) }

    func search(_ query: String) -> [SearchHit] {
        _ = revision
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return [] }
        return (try? engine.search(query, tz: settings.viewZone.identifier)) ?? []
    }

    /// The last times something happened, what is coming up and what is open; empty for an empty query.
    func lifeLog(_ query: String) -> LifeLog {
        _ = revision
        guard !query.trimmingCharacters(in: .whitespaces).isEmpty else { return LifeLog() }
        return (try? engine.lifeLog(query, tz: settings.viewZone.identifier)) ?? LifeLog()
    }

    /// A trip day by day, or nil once it is gone.
    func tripPlan(_ id: String) -> TripPlan? {
        _ = revision
        return try? engine.tripPlan(id, tz: settings.viewZone.identifier)
    }

    func insights(_ start: String, _ end: String) -> Insights? {
        _ = revision
        return try? engine.insights(start, end, tz: settings.viewZone.identifier)
    }

    // MARK: Year

    /// Calendars left out of the Year view, kept while the app is open; nil shows all.
    var yearFilter: Set<String>?

    func year(_ year: Int) -> YearPlan? {
        _ = revision
        return try? engine.year(year, tz: settings.viewZone.identifier, calendarIds: yearFilter.map { Array($0) })
    }

    // MARK: Day notes

    /// The note being written: its id, or `"new"` for one on the selected day. Only one at a time.
    var editingNote: String?
    static let noteLimit = 200

    /// Saves what was typed: nothing new for empty text, and an emptied note is deleted.
    func saveNote(_ note: DayNote?, on date: String, text: String) {
        let text = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.noteLimit))
        editingNote = nil
        if text.isEmpty {
            if let note { change { try $0.removeNote(note.id) } }
        } else if text != note?.text {
            let next = DayNote(id: note?.id ?? Engine.newId(), date: note?.date ?? date, text: text)
            change { try $0.saveNote(next) }
        }
    }

    // MARK: Trips

    /// Trips that are not over, and `current` even when it is.
    func trips(including current: String? = nil) -> [CalendarItem] {
        _ = revision
        return ((try? engine.items()) ?? []).filter { item in
            guard item.isTrip else { return false }
            if item.id == current { return true }
            if case let .allDay(_, end) = item.timeMode { return end >= today }
            return false
        }
        .sorted { $0.title < $1.title }
    }

    /// Things that could be put on `trip`: dated from a year back on, not trips, not already on it.
    func tripCandidates(for trip: String) -> [(day: String, item: CalendarItem)] {
        _ = revision
        let earliest = CivilTime.addDays(today, -365), zone = settings.viewZone
        return ((try? engine.items()) ?? []).filter { $0.kind != .context && $0.tripId != trip && $0.recurrenceMasterId == nil && !$0.isShownOnly }
            .compactMap { item -> (day: String, item: CalendarItem)? in
                let day: String? = switch item.timeMode {
                case let .fixedUtc(start, _): CivilTime.parseInstant(start).map { CivilTime.day($0, in: zone) }
                case let .floatingLocal(start, _, _): String(start.prefix(10))
                case let .allDay(start, _): start
                case .unscheduled: nil
                }
                return day.flatMap { $0 >= earliest ? (day: $0, item: item) : nil }
            }
            .sorted { ($0.day, $0.item.title) < ($1.day, $1.item.title) }
    }

    @discardableResult
    func addToTrip(_ item: CalendarItem, _ trip: String) -> Bool {
        var next = item
        next.tripId = trip
        return save(next)
    }

    /// The trip as text, written to a file for the share sheet; `text` is what is copied.
    func tripText(_ id: String, _ format: TripText.Format) -> TripText? { try? engine.tripText(id, tz: settings.viewZone.identifier, format: format) }

    func tripFile(_ text: TripText) -> URL? {
        let folder = URL.temporaryDirectory.appending(path: "export")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appending(path: text.fileName)
            try Data(text.text.utf8).write(to: url, options: .completeFileProtection)
            return url
        } catch {
            toast = Toast(text: "That couldn’t be exported.", isError: true)
            return nil
        }
    }

    func findTime(_ options: FindTimeOptions) -> [OpenTime] {
        _ = revision
        return (try? engine.findTime(options, tz: settings.viewZone.identifier)) ?? []
    }

    /// Open times to send to somebody, a line each.
    func text(for times: [OpenTime], with otherTz: String?) -> String? {
        try? engine.formatSlots(times, tz: settings.viewZone.identifier, otherTz: otherTz)
    }

    var templates: [ItemTemplate] {
        _ = revision
        return (try? engine.templates()) ?? []
    }

    /// The template an item would make, named after its title and still without an id.
    func template(from item: CalendarItem) -> ItemTemplate? { try? engine.template(from: item) }

    func parse(_ text: String, now: Date = .now) -> ParsedQuickAdd? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        let zone = settings.viewZone
        return try? engine.parse(text, nowLocal: CivilTime.local(now, in: zone), tz: zone.identifier)
    }

    // MARK: Changing

    /// New items as one undo step.
    @discardableResult
    func add(_ items: [CalendarItem]) -> Bool { change { try $0.create(items) } }

    @discardableResult
    func save(_ item: CalendarItem, travel: Engine.TravelChange? = nil) -> Bool { change { try $0.save(item, travel: travel, tz: settings.viewZone.identifier) } }

    @discardableResult
    func save(_ item: CalendarItem, from base: CalendarItem, scope: SeriesScope, travel: Engine.TravelChange? = nil) -> Bool {
        change { try $0.editSeries(base, to: item, scope: scope, tz: settings.viewZone.identifier, travel: travel) }
    }

    @discardableResult
    func setTravel(_ settings: TravelSettings) -> Bool {
        guard settings != travel.settings else { return true }
        guard change({ try $0.setTravel(settings) }) else { return false }
        toast = nil // The switch itself shows what happened.
        return true
    }

    /// `nil` follows the phone. A command like any other, but the picker shows what happened.
    @discardableResult
    func setWeekStart(_ start: WeekStart?) -> Bool {
        var next = preferences
        next.weekStart = start
        guard next != preferences else { return true }
        guard change({ try $0.setPreferences(next) }) else { return false }
        toast = nil
        return true
    }

    /// Switches a holiday calendar on or off. The other preferences stay as they are.
    @discardableResult
    func setHoliday(_ calendar: HolidayCalendar, _ isOn: Bool) -> Bool {
        var next = preferences
        next.holidays.removeAll { $0 == calendar.country }
        if isOn { next.holidays = (next.holidays + [calendar.country]).sorted() }
        guard next != preferences else { return true }
        guard change({ try $0.setPreferences(next) }) else { return false }
        toast = Toast(text: isOn ? "Showing “\(calendar.name)”." : "Hid “\(calendar.name)”.", action: .undo)
        return true
    }

    @discardableResult
    func setTravel(_ travel: Engine.TravelChange) -> Bool { change { try $0.setTravel(travel) } }

    /// What the phone's own calendars hold now. Shown, never saved with Tokizora's.
    func setDevice(_ content: DeviceContent) {
        guard content != device else { return }
        device = content
        try? engine.setDevice(content)
        revision += 1
        updateWidget()
    }

    /// Works out travel times around today and the day on screen. The estimates are built in, so
    /// this is instant; the engine skips what it already knows.
    private func refreshTravel() {
        if updateTravel() { persist() }
    }

    private func updateTravel() -> Bool {
        guard isReady, travel.settings.enabled, !travel.plans.isEmpty else {
            noOrigin = []
            return false
        }
        if settings.useAppleMaps {
            Task { await lookUpTravel() }
            return false
        }
        var (missing, updated) = (Set<String>(), false)
        // The engine looks two weeks around each day.
        for day in Set([today, selectedDay]) {
            guard let result = try? engine.refreshDemoTravel(day, day, tz: settings.viewZone.identifier) else { continue }
            missing.formUnion(result.noOrigin)
            updated = updated || result.updated
        }
        if missing != noOrigin { noOrigin = missing }
        if updated { didChange() }
        return updated
    }

    /// With Apple Maps on, the engine's requests are answered by Apple instead of by demo estimates. An older demo
    /// estimate is asked for again; what Apple can't answer stays as it is.
    func lookUpTravel() async {
        guard isReady, settings.useAppleMaps, travel.settings.enabled, !travel.plans.isEmpty, !isLookingUp else { return }
        isLookingUp = true
        defer { isLookingUp = false }
        let zone = settings.viewZone.identifier
        let demo = travel.plans.filter { $0.value.estimate?.provider == "mock" }.keys
        var requests: [TravelRequest] = []
        for day in Set([today, selectedDay]) {
            requests += (try? engine.travelRequests(day, day, tz: zone)) ?? []
            for key in demo { requests += (try? engine.travelRequests(day, day, tz: zone, force: key)) ?? [] }
        }
        var seen = Set<String>()
        requests = requests.filter { seen.insert($0.itemId + $0.inputFingerprint).inserted }
        let missing = Set(requests.filter { $0.originAddress == nil }.map(\.itemId))
        if missing != noOrigin { noOrigin = missing }
        let answers = await lookup.answers(for: requests)
        guard !answers.isEmpty, let applied = try? engine.applyTravel(answers), !applied.accepted.isEmpty else { return }
        didChange()
        persist()
    }

    private func didChange() {
        revision += 1
        layerColors = engine.layerColors()
        travel = (try? engine.travel()) ?? TravelState()
        preferences = (try? engine.preferences()) ?? EnginePreferences()
    }

    /// The item as it would be after a drag, for `save`.
    func adjusted(_ item: CalendarItem, minutes: Int, lengthDeltaMin: Int, days: Int = 0) -> CalendarItem? {
        var next = item
        guard let time = try? engine.adjusted(item.timeMode, tz: settings.viewZone.identifier, minutes: minutes, lengthDeltaMin: lengthDeltaMin, days: days) else { return nil }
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
        lastImport = ImportEvent(serial: lastImport.serial + 1, items: result.imported + result.updated)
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

    /// Adds a template, or changes one; another with the same name is replaced.
    @discardableResult
    func saveTemplate(_ template: ItemTemplate) -> Bool { changeTemplate { try $0.saveTemplate(template) } }

    @discardableResult
    func removeTemplate(_ template: ItemTemplate) -> Bool { changeTemplate { try $0.removeTemplate(template.id) } }

    /// A template has no item ids, so the toast would not offer Undo by itself.
    private func changeTemplate(_ body: (Engine) throws -> MutationResult?) -> Bool {
        guard change(body) else { return false }
        toast?.action = .undo
        return true
    }

    /// Deleting keeps a copy for thirty days; the toast still offers Undo.
    private func trashed(_ done: Bool) -> Bool {
        if done { toast?.text = "Moved to Trash" }
        return done
    }

    var trash: [TrashLine] {
        _ = revision
        return (try? engine.trash()) ?? []
    }

    @discardableResult
    func restoreFromTrash(_ line: TrashLine) -> Bool { change { try $0.restoreFromTrash(line.id) } }

    /// Deletes for good: one entry or all. There is no undo, so no toast offers one.
    func purgeTrash(_ line: TrashLine?) {
        guard (try? engine.purgeTrash(all: line == nil, id: line?.id)) != nil else { return }
        didChange()
        persist()
        toast = nil
    }

    @discardableResult
    func removeCalendar(_ layer: Layer) -> Bool { trashed(change { try $0.removeLayer(layer.id) }) }

    @discardableResult
    func removeFollowing(_ item: CalendarItem) -> Bool { trashed(change { try $0.removeFollowing(item, tz: settings.viewZone.identifier) }) }

    @discardableResult
    func remove(_ item: CalendarItem) -> Bool { trashed(change { try $0.remove(item, tz: settings.viewZone.identifier) }) }

    @discardableResult
    func removeSeries(of item: CalendarItem) -> Bool { trashed(change { try $0.delete(item.recurrenceMasterId ?? item.id) }) }

    @discardableResult
    func toggleDone(_ item: CalendarItem) -> Bool {
        var next = item
        next.isCompleted.toggle()
        var ids: [String] = []
        guard change({ let result = try $0.save(next); ids = result.affectedIds; return result }) else { return false }
        // A task that comes back by itself says when.
        if next.isCompleted, item.repeatAfterDays != nil,
           let day = ids.filter({ $0 != item.id }).compactMap({ (try? engine.item($0)) ?? nil }).first.flatMap(startDay) {
            toast?.text += ". Next: \(CivilTime.title(day, "d MMM"))"
        }
        return true
    }

    /// The day an item starts, as the calendar shows it.
    private func startDay(_ item: CalendarItem) -> String? {
        switch item.timeMode {
        case let .fixedUtc(start, _): CivilTime.parseInstant(start).map { CivilTime.day($0, in: settings.viewZone) }
        case let .floatingLocal(start, _, _): String(start.prefix(10))
        case let .allDay(start, _): start
        case .unscheduled: nil
        }
    }

    @discardableResult
    func runningLate(by minutes: Int, now: Date = .now) -> Bool {
        let zone = settings.viewZone
        return change {
            try $0.shiftRemaining(date: CivilTime.day(now, in: zone), afterMinute: CivilTime.minuteOfDay(now, in: zone),
                                  deltaMin: minutes, tz: zone.identifier)
        }
    }

    /// Running late from `now`: moves what can move, up to the next fixed plan. The toast says what happened.
    @discardableResult
    func runLate(by minutes: Int, now: Date = .now) -> RunLate? { runLate(from: now, by: minutes) }

    /// The same from an alert: from that event, which may be answered after it began, or the evening before a midnight event.
    @discardableResult
    func runLate(for start: Date, by minutes: Int, now: Date = .now) -> RunLate? {
        runLate(from: CivilTime.day(now, in: settings.viewZone) == CivilTime.day(start, in: settings.viewZone) ? min(now, start) : start, by: minutes)
    }

    private func runLate(from: Date, by minutes: Int) -> RunLate? {
        let zone = settings.viewZone
        var run: RunLate?
        let moved = change {
            let result = try $0.runLate(date: CivilTime.day(from, in: zone), afterMinute: CivilTime.minuteOfDay(from, in: zone), deltaMin: minutes, tz: zone.identifier)
            run = result
            return result.result
        }
        // Nothing to move is not a change, so it has no toast of its own.
        if let run { toast = Toast(text: run.summary, action: moved ? .undo : nil) }
        return run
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
            didChange()
            _ = updateTravel()
            toast = Toast(text: result.undoLabel, action: result.affectedIds.isEmpty ? nil : action)
        } catch {
            toast = Toast(text: Self.message(for: error), isError: true)
            return false
        }
        persist()
        return true
    }

    // MARK: Account sync (the records only pass through; `CloudSync` runs it)

    /// What the engine knows of the sync: its account, unsent changes, conflicts.
    var cloud: CloudStatus {
        _ = revision
        return (try? engine.cloudStatus()) ?? CloudStatus()
    }

    /// Starts syncing with an account, or stops with nil. The calendar stays either way.
    func link(_ userId: String?) {
        guard isReady, cloud.userId != userId else { return }
        try? engine.cloudUnlink()
        if let userId { try? engine.cloudLink(userId) }
        revision += 1
        persist()
    }

    /// Settles an item that was changed on two devices.
    func resolve(_ conflict: CloudConflict, keep: CloudKeep) {
        change { try $0.cloudResolve(conflict.itemId, keep: keep) }
        guard keep == .theirs else { return }
        // The other version stayed: no edit, but one conflict less to keep.
        revision += 1
        persist()
    }

    /// Leaves nothing on this phone. False (and a message) when that could not be saved.
    func clear() -> Bool {
        let next = Engine()
        do { try file.write(next.snapshot()) } catch {
            toast = Toast(text: "The calendar is still on this device: it couldn’t be removed.", isError: true)
            return false
        }
        try? FileManager.default.removeItem(at: file.replacedFolder)
        replaced = nil
        adopt(next)
        return true
    }

    private func persist() {
        do {
            try file.write(engine.snapshot())
        } catch {
            toast = Toast(text: "This change isn’t saved yet. Check that your \(Device.name) has free space.", isError: true)
        }
        updateWidget()
        onSaved()
    }

    /// Gives the home-screen widget the calendar as it is now. Test calendars stay out of it.
    func updateWidget() {
        guard isReady, file.url == SnapshotFile.standard.url, let snapshot = try? engine.snapshot() else { return }
        WidgetData(snapshot: snapshot, appearance: settings.appearance == .dynamic ? (isDaylight ? "asazora" : "yozora") : settings.appearance.rawValue, fixedZone: settings.fixedZone, device: device, shadeBusy: settings.shadeBusyDays).publish()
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

extension CalendarStore: SyncedCalendar {
    func cloudCursor() throws -> Int64 { try engine.cloudStatus().cursor }
    func cloudPush(nowMs: Int64) throws -> CloudPush { try engine.cloudPush(nowMs: nowMs) }

    func cloudApply(_ records: CloudRecords, cursor: Int64) throws {
        let applied = try engine.cloudApply(records, cursor: cursor)
        if applied.changed {
            (canUndo, canRedo) = (engine.canUndo, engine.canRedo)
            didChange()
            _ = updateTravel()
        }
        if !applied.conflictIds.isEmpty { toast = Toast(text: "Changed on two devices. Choose a version in Settings, Sync.") }
        persist()
    }

    func cloudPushed(sent: CloudRecords, taken: CloudRecords) throws {
        try engine.cloudPushed(sent: sent, taken: taken)
        revision += 1
        persist()
    }
}
