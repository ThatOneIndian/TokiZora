import Foundation

// Swift mirror of the wire types in crates/tokizora-core/src/model.rs. `CalendarItem` carries every
// field: an update replaces the whole item, so a field missing here would be erased by an edit.

public enum ItemKind: String, Codable, CaseIterable, Sendable {
    case event, task, tbdDraft, context
}

public enum TimeMode: Equatable, Hashable, Sendable {
    case fixedUtc(startUtc: String, endUtc: String)
    case floatingLocal(startLocal: String, endLocal: String, originTz: String?)
    case allDay(startDate: String, endDate: String)
    case unscheduled
}

extension TimeMode: Codable {
    private enum Key: String, CodingKey {
        case kind, startUtc, endUtc, startLocal, endLocal, originTz, startDate, endDate
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        func text(_ key: Key) throws -> String { try c.decode(String.self, forKey: key) }
        switch try text(.kind) {
        case "fixedUtc": self = .fixedUtc(startUtc: try text(.startUtc), endUtc: try text(.endUtc))
        case "floatingLocal":
            self = .floatingLocal(startLocal: try text(.startLocal), endLocal: try text(.endLocal),
                                  originTz: try c.decodeIfPresent(String.self, forKey: .originTz))
        case "allDay": self = .allDay(startDate: try text(.startDate), endDate: try text(.endDate))
        case "unscheduled": self = .unscheduled
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown time mode \(other)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case let .fixedUtc(start, end):
            try c.encode("fixedUtc", forKey: .kind)
            try c.encode(start, forKey: .startUtc)
            try c.encode(end, forKey: .endUtc)
        case let .floatingLocal(start, end, origin):
            try c.encode("floatingLocal", forKey: .kind)
            try c.encode(start, forKey: .startLocal)
            try c.encode(end, forKey: .endLocal)
            try c.encodeIfPresent(origin, forKey: .originTz)
        case let .allDay(start, end):
            try c.encode("allDay", forKey: .kind)
            try c.encode(start, forKey: .startDate)
            try c.encode(end, forKey: .endDate)
        case .unscheduled:
            try c.encode("unscheduled", forKey: .kind)
        }
    }
}

public struct Buffers: Codable, Equatable, Hashable, Sendable {
    public var prepMin: Int
    public var travelMin: Int
    public var recoveryMin: Int
    public init(prepMin: Int = 0, travelMin: Int = 0, recoveryMin: Int = 0) {
        (self.prepMin, self.travelMin, self.recoveryMin) = (prepMin, travelMin, recoveryMin)
    }
}

public struct ChecklistItem: Codable, Equatable, Hashable, Identifiable, Sendable {
    public var id: String
    public var label: String
    public var done: Bool
    public init(id: String, label: String, done: Bool = false) {
        (self.id, self.label, self.done) = (id, label, done)
    }
}

public struct ImportSource: Codable, Equatable, Hashable, Sendable {
    public var uid: String
    public var recurrenceId: String?
    public var calendarName: String
    public var importId: String
}

public struct CalendarItem: Codable, Equatable, Hashable, Identifiable, Sendable {
    public var id: String
    public var calendarId: String
    public var externalId: String?
    public var icalUid: String?
    public var kind: ItemKind
    public var title: String
    public var notes: String
    public var location: String
    public var timeMode: TimeMode
    public var buffers: Buffers
    public var rrule: String?
    public var recurrenceMasterId: String?
    public var originalStartUtc: String?
    public var isCancelled: Bool
    public var isCompleted: Bool
    public var checklist: [ChecklistItem]
    public var colorHex: String?
    public var syncState: String
    public var importSource: ImportSource?
    public var originTz: String?
    public var recurrenceTzMode: String?
    /// Minutes of notice before prep and travel begin. `nil`: the app's setting; negative: no alert.
    public var alertLeadMin: Int?

    public init(id: String, kind: ItemKind = .event, title: String = "", timeMode: TimeMode = .unscheduled) {
        self.id = id
        self.kind = kind
        self.title = title
        self.timeMode = timeMode
        calendarId = "local"
        notes = ""
        location = ""
        buffers = Buffers()
        isCancelled = false
        isCompleted = false
        checklist = []
        syncState = "localOnly"
    }
}

public struct QuietHours: Codable, Equatable, Sendable {
    public var startMin: Int
    public var endMin: Int
    public var collapsed: Bool
    public var seamPx: Double
    public var gridStartMin: Int
    public var totalGridPx: Double
    public var hiddenItemCount: Int
    public var label: String
}

public struct LayoutSpan: Codable, Equatable, Sendable {
    public var topPx: Double
    public var heightPx: Double
    public var durationMin: Int
}

public struct TimedItem: Codable, Equatable, Identifiable, Sendable {
    public var id: String { occurrenceId }
    public var item: CalendarItem
    public var occurrenceId: String
    public var date: String
    public var startLabel: String
    public var endLabel: String
    public var isFloating: Bool
    public var isRecurring: Bool
    public var startMin: Int
    public var endMin: Int
    public var columnIndex: Int
    public var columnCount: Int
    public var coreSpan: LayoutSpan
    public var prepWing: LayoutSpan?
    public var travelWing: LayoutSpan?
    public var recoveryWing: LayoutSpan?
    public var hasBufferConflict: Bool
    public var hasCoreConflict: Bool
    public var layerColor: String?
    public var readOnly: Bool
    public var busyOnly: Bool
    /// Set when the travel time is worked out automatically.
    public var travelAuto: TravelAuto?
}

public struct ProjectedDay: Codable, Equatable, Identifiable, Sendable {
    public var id: String { date }
    public var date: String
    public var contextRibbons: [CalendarItem]
    public var allDayItems: [CalendarItem]
    public var timedItems: [TimedItem]
    public var quietHours: QuietHours
}

public struct ProjectedRange: Codable, Equatable, Sendable {
    public var days: [ProjectedDay]
    public var contextRibbons: [CalendarItem]
}

public struct ParsedToken: Codable, Equatable, Sendable {
    public var kind: String
    public var label: String
    public var startIndex: Int
}

public struct ParsedQuickAdd: Codable, Equatable, Sendable {
    public var draft: CalendarItem
    public var tokens: [ParsedToken]
    public var summary: String
    /// What could not be meant as typed ("2/30"), in words for the user.
    public var warnings: [String]?

    /// "Every Tue, Thu", when the item repeats.
    public var repeatText: String? { draft.rrule == nil ? nil : tokens.last { $0.kind == "repeat" }?.label }
}

/// A "time to leave" / "starting soon" alert (`Alert` in crates/tokizora-core/src/alerts.rs).
public struct EventAlert: Codable, Equatable, Sendable {
    public var key: String
    public var occurrenceId: String
    public var title: String
    public var leadText: String?
    public var location: String
    public var startsAt: String
    public var isFloating: Bool
    public var fireAtMs: Int64
    public var startMs: Int64
}

/// Which occurrences of a repeating item a change is for.
public enum SeriesScope: String, Codable, CaseIterable, Sendable {
    case one, following, all

    /// What the edit of one occurrence can apply to. Empty when nothing changed; a single `one` needs
    /// no question. Mirrors scopesForEdit in apps/web/src/utils/seriesEdit.ts.
    public static func choices(from base: CalendarItem, to item: CalendarItem) -> [SeriesScope] {
        if base == item { return [] }
        var undone = item
        undone.isCompleted = base.isCompleted
        // Done or without a date is about this one only.
        if item.timeMode == .unscheduled || undone == base { return [.one] }
        if base.rrule != item.rrule { return item.rrule == nil ? [.following] : [.following, .all] }
        return allCases
    }
}

/// A search result, ready to open: for a repeating item, its next occurrence (or the last one).
public struct SearchHit: Codable, Equatable, Identifiable, Sendable {
    public var id: String { item.id }
    public var item: CalendarItem
    public var date: String?
    public var isPast: Bool
    public var isRepeating: Bool
}

public enum TravelMode: String, Codable, CaseIterable, Sendable { case driving, transit, walking, cycling }

/// Where a trip to an event starts. `auto`: the event before it that day, or else home.
public enum TravelOrigin: Codable, Hashable, Sendable {
    case auto, home, work, custom(String)

    private enum Key: String, CodingKey { case kind, address }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "home": self = .home
        case "work": self = .work
        case "custom": self = .custom(try c.decode(String.self, forKey: .address))
        default: self = .auto
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case .auto: try c.encode("auto", forKey: .kind)
        case .home: try c.encode("home", forKey: .kind)
        case .work: try c.encode("work", forKey: .kind)
        case let .custom(address):
            try c.encode("custom", forKey: .kind)
            try c.encode(address, forKey: .address)
        }
    }
}

public struct TravelEstimate: Codable, Equatable, Sendable {
    public var minutes: Int
    public var provider: String
    public var computedAtMs: Int64
    public var originLabel: String
    public var inputFingerprint: String
}

/// Automatic travel for one event, or for a whole series.
public struct TravelPlan: Codable, Equatable, Sendable {
    public var mode: TravelMode
    public var origin: TravelOrigin
    public var estimate: TravelEstimate?
    public init(mode: TravelMode, origin: TravelOrigin = .auto) { (self.mode, self.origin) = (mode, origin) }
}

public struct TravelSettings: Codable, Equatable, Sendable {
    public var enabled = false
    public var defaultMode = TravelMode.driving
    public var homeAddress: String?
    public var workAddress: String?
    public init() {}
}

public struct TravelState: Codable, Equatable, Sendable {
    public var settings = TravelSettings()
    public var plans: [String: TravelPlan] = [:]
    public init() {}
}

public struct TravelAuto: Codable, Equatable, Sendable {
    public var minutes: Int
}

public struct DemoTravel: Codable, Equatable, Sendable {
    /// Items that can't be planned until it is known where they start from.
    public var noOrigin: [String]
    public var updated: Bool
}

/// What the phone's own calendars hold. Every id starts with `prefix`.
public struct DeviceContent: Codable, Equatable, Sendable {
    public static let prefix = "device:"
    /// Holidays are shown the same way, by the engine itself.
    public static let holidayPrefix = "holidays:"
    public var calendars: [Layer] = []
    public var events: [CalendarItem] = []
    public init() {}
}

/// First day of the week (`WeekStart` in model.rs).
public enum WeekStart: String, Codable, CaseIterable, Sendable { case sunday, monday, saturday }

/// The engine's own preferences (`EnginePreferences` in model.rs). Every field is kept, because
/// `setPreferences` replaces them all: read, change what you mean to, write back.
public struct EnginePreferences: Codable, Equatable, Sendable {
    public var syncLocalOnlyItems = false
    /// `origin` or `followCurrent`.
    public var defaultRecurrenceTzMode = "origin"
    /// `nil` follows the device.
    public var weekStart: WeekStart?
    /// Country codes of the holiday calendars that are on (`jp`, `us`).
    public var holidays: [String] = []

    public init() {}

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        syncLocalOnlyItems = try c.decodeIfPresent(Bool.self, forKey: .syncLocalOnlyItems) ?? false
        defaultRecurrenceTzMode = try c.decodeIfPresent(String.self, forKey: .defaultRecurrenceTzMode) ?? "origin"
        weekStart = try c.decodeIfPresent(WeekStart.self, forKey: .weekStart)
        holidays = try c.decodeIfPresent([String].self, forKey: .holidays) ?? []
    }
}

/// A built-in calendar of public holidays that can be switched on (`HolidayCalendar` in holidays.rs).
public struct HolidayCalendar: Codable, Equatable, Identifiable, Sendable {
    public var id: String { calendarId }
    /// `jp` or `us`: the code `EnginePreferences.holidays` uses.
    public var country: String
    public var calendarId: String
    public var name: String
    public var colorHex: String
    public var isOn: Bool
}

public struct MutationResult: Codable, Equatable, Sendable {
    public var undoLabel: String
    public var affectedIds: [String]
    public var canUndo: Bool
    public var canRedo: Bool
}

/// A calendar. Items name it in `calendarId`.
public struct Layer: Codable, Equatable, Identifiable, Sendable {
    public struct Sharing: Codable, Equatable, Sendable { public var myRole: String }

    public var id: String
    public var name: String
    public var colorHex: String?
    public var sharing: Sharing?
    public var subscription: LayerSubscription

    public init(id: String, name: String, colorHex: String? = nil) {
        (self.id, self.name, self.colorHex) = (id, name, colorHex)
        subscription = LayerSubscription(showOnHome: true, colorOverride: nil, muted: false)
    }

    public var color: String? { subscription.colorOverride ?? colorHex }
    public var isWritable: Bool { sharing.map { ["owner", "editor"].contains($0.myRole) } ?? true }
    /// Holds everything made on this phone, so it can't be removed.
    public var isMain: Bool { sharing == nil && ["local", "tokizora-local"].contains(id) }
    public var displayName: String { isMain && ["", "Local", id].contains(name) ? "Personal" : name }
}

public struct LayerSubscription: Codable, Equatable, Sendable {
    public var showOnHome: Bool
    public var colorOverride: String?
    public var muted: Bool
}

public struct IcsExport: Codable, Equatable, Sendable {
    public var fileName: String
    public var text: String
    public var count: Int
}

/// What is in a backup, to show before it replaces anything. Counts have a repeating item once.
public struct BackupSummary: Codable, Equatable, Sendable {
    public var createdMs: Int64?
    public var eventCount: Int
    public var taskCount: Int
    public var calendarCount: Int
    /// First and last day with something on it, `YYYY-MM-DD` in the view zone.
    public var firstDate: String?
    public var lastDate: String?

    public init(createdMs: Int64? = nil, eventCount: Int = 0, taskCount: Int = 0, calendarCount: Int = 0, firstDate: String? = nil, lastDate: String? = nil) {
        (self.createdMs, self.eventCount, self.taskCount, self.calendarCount) = (createdMs, eventCount, taskCount, calendarCount)
        (self.firstDate, self.lastDate) = (firstDate, lastDate)
    }
}

/// Everything in one file, ready to be written: `Tokizora 2026-12-13 1830.json`.
public struct Backup: Codable, Equatable, Sendable {
    public var fileName: String
    public var text: String
    public var summary: BackupSummary
}

/// After a restore: what came in and, as a backup of its own, what it replaced (nil when nothing was there).
public struct Restored: Codable, Equatable, Sendable {
    public var summary: BackupSummary
    public var replaced: Backup?
}

public struct IcsImport: Codable, Equatable, Sendable {
    public var imported: Int
    public var updated: Int
    public var failed: Int
    public var layerName: String
    public var mutation: MutationResult
}

public struct FindTimeOptions: Codable, Equatable, Sendable {
    public var durationMin = 60
    public var buffers = Buffers()
    public var days = 7
    /// Minutes of the day the event must fall between, in both zones.
    public var earliestMin = 9 * 60
    public var latestMin = 18 * 60
    public var otherTz: String?
    public var weekdaysOnly = true
    public var limit = 60

    public init() {}
}

/// A trip day by day.
public struct TripPlan: Codable, Equatable, Sendable {
    public struct Day: Codable, Equatable, Identifiable, Sendable {
        public var id: String { date }
        public var date: String
        /// `1` on the first day.
        public var number: Int
        public var isToday: Bool
        public var entries: [Entry]
    }

    public struct Entry: Codable, Equatable, Identifiable, Sendable {
        public var id: String { item.id }
        public var item: CalendarItem
        public var startLabel: String?
        public var endLabel: String?
        /// The last day, for something that runs on past this one.
        public var until: String?
    }

    public var item: CalendarItem
    public var startDate: String
    public var endDate: String
    /// `0` on the first day, negative once it has begun.
    public var startsInDays: Int
    public var isOver: Bool
    public var days: [Day]
    public var entryCount: Int
    public var openDays: Int

    /// "5 days · starts tomorrow · 1 day still open"
    public var summary: String {
        func count(_ n: Int) -> String { n == 1 ? "1 day" : "\(n) days" }
        let today = days.first(where: \.isToday)
        let when = isOver ? "over" : today.map { "day \($0.number) today" } ?? (startsInDays == 1 ? "starts tomorrow" : "starts in \(count(startsInDays))")
        return ([count(days.count), when] + (openDays > 0 && !isOver ? ["\(count(openDays)) still open"] : [])).joined(separator: " · ")
    }
}

extension CalendarItem {
    /// Covers more than one day and is not an event itself, so it opens as a plan.
    public var isTrip: Bool {
        if kind == .context, case let .allDay(start, end) = timeMode { start < end } else { false }
    }
}

public struct OpenTime: Codable, Equatable, Identifiable, Sendable {
    public struct Other: Codable, Equatable, Sendable {
        public var date: String
        public var startLabel: String
        public var endLabel: String
        public var dayOffset: Int
    }

    public var id: String { startUtc }
    public var date: String
    public var startUtc: String
    public var endUtc: String
    public var startLabel: String
    public var endLabel: String
    public var other: Other?
    /// Something that lasts all day, such as a trip.
    public var dayNote: String?
}
